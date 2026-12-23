// End-to-end check of the features carried over from the older app (success
// stories, wellness journal, resource bookmarks and ratings, mentorship survey,
// matches, reviews and milestones, video calls, document edits), on PGlite.
// Each module also checks that one member can't read or change another's rows.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5000 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let log = "";

async function startServer() {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production", DB_DRIVER: "pglite", PORT: String(PORT) };
  delete env.DATABASE_URL;
  delete env.NEON_AUTH_BASE_URL;
  delete env.GEMINI_API_KEY;
  server = spawn(process.execPath, ["--import", "tsx", "server.ts"], { cwd: root, env });
  server.stdout?.on("data", (d) => (log += d));
  server.stderr?.on("data", (d) => (log += d));
  for (let i = 0; i < 450; i++) { // up to 90s: parallel PGlite startup is slow on small CI runners
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start:\n${log}`);
}

after(() => {
  server?.kill();
});

async function call(method: string, url: string, token?: string, body?: unknown) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data };
}

async function ok(method: string, url: string, token?: string, body?: unknown) {
  const r = await call(method, url, token, body);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status} ${JSON.stringify(r.data)}\n${log.slice(-2000)}`);
  return r.data;
}

type Member = { token: string; id: string };
let A: Member, B: Member, C: Member;

async function member(username: string, extra: Record<string, unknown> = {}): Promise<Member> {
  const r = await ok("POST", "/api/auth/register", undefined, { username, email: `${username}@example.com`, password: `pw-${username}-1`, ...extra });
  await ok("POST", "/api/me/agreements", r.token, { adult: true, terms: true });
  return { token: r.token, id: r.user.id };
}

before(async () => {
  await startServer();
  A = await member("ana", { facility: "Folsom State Prison", location: "Denver, CO" });
  B = await member("bo", { facility: "Folsom State Prison", location: "Denver, CO" });
  C = await member("cy", { location: "Austin, TX" });
});

test("everything new needs a signed-in member", async () => {
  for (const [method, url] of [
    ["GET", "/api/testimonials"], ["GET", "/api/wellness/journals"], ["GET", "/api/resources/bookmarks"],
    ["GET", "/api/resources/ratings"], ["GET", "/api/mentorship/survey"], ["GET", "/api/mentorship/matches"],
    ["GET", "/api/mentorship/reviews"], ["GET", "/api/video-calls/active"], ["POST", "/api/ai/chat"],
  ]) {
    assert.equal((await call(method, url)).status, 401, `${method} ${url} without a token`);
  }
});

test("profile: the older app's extra fields save, validate, and respect hidden history", async () => {
  await ok("PUT", "/api/users/profile", A.token, { history: "Folsom State Prison", location: "Denver, CO", bio: "hi", public_status: "Open to meet", interests: "Tech & Coding", looking_to_meet: true, age: 34, pronouns: "she/her", incarceration_details: "6 years", hide_history: true });
  const mine = await ok("GET", "/api/users/profile", A.token);
  assert.equal(mine.public_status, "Open to meet");
  assert.equal(mine.looking_to_meet, true);
  assert.equal(mine.age, 34);
  // Fields left out keep their values.
  await ok("PUT", "/api/users/profile", A.token, { bio: "hello" });
  const again = await ok("GET", "/api/users/profile", A.token);
  assert.equal(again.pronouns, "she/her");
  assert.equal(again.hide_history, 1);
  const seen = (await ok("GET", "/api/users", B.token)).find((u: any) => u.id === A.id);
  assert.equal(seen.history, "Hidden");
  assert.equal(seen.incarceration_details, "", "hidden history hides incarceration details too");
  assert.equal(seen.public_status, "Open to meet");
  assert.equal((await call("PUT", "/api/users/profile", A.token, { age: 5 })).status, 400);
  assert.equal((await call("PUT", "/api/users/profile", A.token, { wellness_reminder_time: "25:99" })).status, 400);
  await ok("PUT", "/api/users/profile", A.token, { hide_history: false });
});

test("success stories: post, list, like once, comment, and only the author or a moderator deletes", async () => {
  assert.equal((await call("POST", "/api/testimonials", A.token, { content: "   " })).status, 400);
  const story = await ok("POST", "/api/testimonials", A.token, { title: "Home", content: "Two years free.", category: "career", tags: "Coding" });
  const list = await ok("GET", "/api/testimonials", B.token);
  assert.equal(list.length, 1);
  assert.equal(list[0].author_name, "ana");
  assert.equal(list[0].user_id, A.id);
  assert.deepEqual(list[0].comments, []);

  assert.equal((await ok("POST", `/api/testimonials/${story.id}/like`, B.token)).likes_count, 1);
  assert.equal((await ok("POST", `/api/testimonials/${story.id}/like`, B.token)).likes_count, 1, "a second like from the same member doesn't count");
  assert.equal((await ok("POST", `/api/testimonials/${story.id}/like`, C.token)).likes_count, 2);
  assert.equal((await call("POST", "/api/testimonials/nope/like", B.token)).status, 404);

  const commented = await ok("POST", `/api/testimonials/${story.id}/comments`, B.token, { content: "Proud of you", author_name: "ana" });
  assert.equal(commented.comments.length, 1);
  assert.equal(commented.comments[0].author_name, "bo", "comments carry the commenter's own name");

  assert.equal((await ok("GET", "/api/search?q=two%20years", C.token)).stories.length, 1);

  assert.equal((await call("DELETE", `/api/testimonials/${story.id}`, B.token)).status, 403, "another member can't delete it");
  await ok("DELETE", `/api/testimonials/${story.id}`, A.token);
  assert.equal((await ok("GET", "/api/testimonials", B.token)).length, 0);
});

test("wellness journal: private to its writer, with validated stress levels", async () => {
  await ok("POST", "/api/wellness/journals", A.token, { title: "Day 1", content: "Felt steady.", stress_level: 2 });
  await ok("POST", "/api/wellness/journals", A.token, { content: "Quick check-in." });
  assert.equal((await call("POST", "/api/wellness/journals", A.token, { content: "x", stress_level: 9 })).status, 400);
  assert.equal((await call("POST", "/api/wellness/journals", A.token, { content: "" })).status, 400);
  const mine = await ok("GET", "/api/wellness/journals", A.token);
  assert.equal(mine.length, 2);
  assert.equal(mine.find((j: any) => j.title === "Daily Reflection").stress_level, 3);
  assert.deepEqual(await ok("GET", "/api/wellness/journals", B.token), [], "another member sees none of them");
});

test("wellness reminders: one nudge for a member who turned them on and hasn't journaled", async () => {
  await ok("PUT", "/api/users/profile", C.token, { wellness_reminders: true });
  const first = (await ok("GET", "/api/notifications", C.token)).filter((n: any) => n.type === "wellness_reminder");
  const second = (await ok("GET", "/api/notifications", C.token)).filter((n: any) => n.type === "wellness_reminder");
  assert.equal(first.length, 1);
  assert.equal(second.length, 1, "no second reminder within 12 hours");
  assert.equal((await ok("GET", "/api/notifications", A.token)).filter((n: any) => n.type === "wellness_reminder").length, 0);
});

test("resources: bookmarks toggle per member, ratings are shared and one per member", async () => {
  const on = await ok("POST", "/api/resources/bookmarks/toggle", A.token, { resource_id: "mh-988", resource_type: "mental_health", resource_title: "988 Lifeline" });
  assert.equal(on.bookmarked, true);
  assert.equal(on.bookmarks.length, 1);
  assert.deepEqual(await ok("GET", "/api/resources/bookmarks", B.token), [], "bookmarks are private");
  const off = await ok("POST", "/api/resources/bookmarks/toggle", A.token, { resource_id: "mh-988" });
  assert.equal(off.bookmarked, false);
  assert.equal((await ok("GET", "/api/resources/bookmarks", A.token)).length, 0);
  assert.equal((await call("POST", "/api/resources/bookmarks/toggle", A.token, { resource_id: "<script>" })).status, 400);

  await ok("POST", "/api/resources/mh-988/rate", A.token, { rating: 5, review_note: "Answered fast" });
  await ok("POST", "/api/resources/mh-988/rate", A.token, { rating: 4 }); // changes A's rating, doesn't add one
  const rated = await ok("POST", "/api/resources/mh-988/rate", B.token, { rating: 2, verified_reliable: false });
  assert.equal(rated.summary.total_ratings, 2);
  assert.equal(rated.summary.average_rating, 3);
  assert.equal(rated.summary.verified_count, 1);
  assert.equal(rated.summary.user_rating, 2);
  const all = await ok("GET", "/api/resources/ratings", C.token);
  assert.equal(all["mh-988"].total_ratings, 2);
  assert.equal(all["mh-988"].user_rating, null);
  assert.ok(all["mh-988"].reviews.every((r: any) => r.user_id === undefined), "ratings don't expose member ids");
  assert.equal((await call("POST", "/api/resources/mh-988/rate", C.token, { rating: 6 })).status, 400);
});

test("mentorship: survey, matches, anonymous request, milestones, and reviews", async () => {
  assert.deepEqual(await ok("GET", "/api/mentorship/survey", B.token), { survey: null });
  const saved = await ok("PUT", "/api/mentorship/survey", B.token, { role_preference: "mentor", interests: ["Tech & Coding", 7], life_goals: ["Get Off Paper"], cadence: "weekly" });
  assert.deepEqual(saved.survey.interests, ["Tech & Coding"], "non-text interests are dropped");
  assert.equal((await ok("GET", "/api/mentorship/survey", B.token)).survey.role_preference, "mentor");
  assert.equal((await ok("GET", "/api/mentors", A.token)).some((m: any) => m.id === B.id), true, "offering to mentor lists the member as a mentor");
  assert.equal((await call("PUT", "/api/mentorship/survey", B.token, { role_preference: "boss" })).status, 400);

  await ok("PUT", "/api/mentorship/survey", A.token, { role_preference: "mentee", interests: ["Tech & Coding"], life_goals: ["Get Off Paper"], cadence: "weekly" });
  const matches = await ok("GET", "/api/mentorship/matches", A.token);
  assert.equal(matches[0].user.id, B.id, "the mentor sharing goals, interests and facility ranks first");
  assert.equal(matches[0].matchRole, "mentor");
  assert.equal(matches[0].facilityMatch, true);
  assert.equal(matches[0].locationMatch, true);
  assert.ok(matches.every((m: any) => m.user.id !== A.id));

  // Reviews need a mentorship the mentor accepted.
  assert.equal((await call("POST", "/api/mentorship/reviews", A.token, { mentor_id: B.id, rating: 5, review_text: "Great" })).status, 403);

  assert.equal((await call("POST", "/api/mentorships/request", A.token, { mentorId: A.id })).status, 400);
  await ok("POST", "/api/mentorships/request", A.token, { mentorId: B.id, message: "Can you help?", isAnonymous: true, activateImmediately: true });
  const asMentor = await ok("GET", "/api/mentorships", B.token);
  assert.equal(asMentor[0].status, "pending", "a request waits for the mentor");
  assert.equal(asMentor[0].mentee_name, "Anonymous Mentee");
  assert.equal(asMentor[0].mentee_id, null, "the mentor doesn't get the anonymous mentee's id");
  assert.equal(asMentor[0].milestones.length, 6);
  assert.equal((await ok("GET", "/api/kites/conversations", B.token))[0].other_user_name, "Anonymous Mentee");
  assert.equal((await ok("GET", "/api/mentorships", A.token))[0].mentee_name, "ana");
  const msId = asMentor[0].id;

  // Only the mentor accepts, and only the two of them touch the milestones.
  assert.equal((await call("PUT", `/api/mentorships/${msId}/status`, A.token, { status: "active" })).status, 403);
  assert.equal((await call("PUT", `/api/mentorships/${msId}/status`, C.token, { status: "completed" })).status, 403);
  await ok("PUT", `/api/mentorships/${msId}/status`, B.token, { status: "active" });
  const ticked = asMentor[0].milestones.map((m: any, i: number) => ({ ...m, completed: i === 0 }));
  assert.equal((await call("PUT", `/api/mentorships/${msId}/milestones`, C.token, { milestones: ticked })).status, 403, "an outsider can't change the milestones");
  assert.equal((await call("PUT", `/api/mentorships/${msId}/milestones`, A.token, { milestones: "nope" })).status, 400);
  await ok("PUT", `/api/mentorships/${msId}/milestones`, A.token, { milestones: ticked, toggledMilestoneTitle: ticked[0].title });
  assert.equal((await ok("GET", "/api/mentorships", B.token))[0].milestones[0].completed, true);
  assert.ok((await ok("GET", "/api/notifications", B.token)).some((n: any) => n.type === "mentorship_milestone" && n.content.startsWith("Your anonymous mentee")));

  // Reviews
  assert.equal((await call("POST", "/api/mentorship/reviews", B.token, { mentor_id: B.id, rating: 5, review_text: "me" })).status, 400);
  assert.equal((await call("POST", "/api/mentorship/reviews", A.token, { mentor_id: B.id, rating: 0, review_text: "x" })).status, 400);
  const posted = await ok("POST", "/api/mentorship/reviews", A.token, { mentor_id: B.id, rating: 5, communication_rating: 4, review_text: "Steady and honest", highlights: ["Lived Experience"], is_anonymous: true });
  assert.equal(posted.summary.total_reviews, 1);
  assert.equal(posted.summary.user_review.reviewer_name, "ana", "the reviewer sees their own name");
  await ok("POST", "/api/mentorship/reviews", A.token, { mentor_id: B.id, rating: 4, review_text: "Edited", is_anonymous: true });
  const reviews = await ok("GET", "/api/mentorship/reviews", C.token);
  assert.equal(reviews[B.id].total_reviews, 1, "editing doesn't add a second review");
  assert.equal(reviews[B.id].average_rating, 4);
  assert.equal(reviews[B.id].reviews[0].reviewer_name, "Anonymous Mentee");
  assert.equal(reviews[B.id].reviews[0].reviewer_id, null);
  const reviewId = posted.summary.user_review.id;
  assert.equal((await call("DELETE", `/api/mentorship/reviews/${reviewId}`, C.token)).status, 403, "another member can't delete it");
  assert.equal((await ok("DELETE", `/api/mentorship/reviews/${reviewId}`, A.token)).summary.total_reviews, 0);
});

test("video calls: only the two members on a call see it, answer it and signal on it", async () => {
  assert.equal((await call("POST", "/api/video-calls", A.token, { receiverId: A.id })).status, 400);
  assert.equal((await call("POST", "/api/video-calls", A.token, { receiverId: "nobody" })).status, 404);
  const { callId } = await ok("POST", "/api/video-calls", A.token, { receiverId: B.id });
  const ringing = await ok("GET", "/api/video-calls/active", B.token);
  assert.equal(ringing.call.id, callId);
  assert.equal(ringing.call.caller_name, "ana");
  assert.equal((await ok("GET", "/api/video-calls/active", C.token)).call, null);
  assert.equal((await call("GET", `/api/video-calls/${callId}`, C.token)).status, 404, "an outsider can't read the call");
  assert.equal((await call("PUT", `/api/video-calls/${callId}/status`, C.token, { status: "completed" })).status, 403);
  assert.equal((await call("PUT", `/api/video-calls/${callId}/status`, A.token, { status: "connected" })).status, 403, "the caller can't answer for the other member");

  await ok("POST", "/api/video-signals", A.token, { callId, receiverId: B.id, type: "offer", payload: JSON.stringify({ sdp: "v=0" }) });
  assert.equal((await call("POST", "/api/video-signals", C.token, { callId, receiverId: B.id, type: "offer", payload: "{}" })).status, 404, "an outsider can't signal on the call");
  assert.equal((await call("POST", "/api/video-signals", A.token, { callId, receiverId: C.id, type: "offer", payload: "{}" })).status, 403, "signals go only to the other member");
  assert.equal((await call("POST", "/api/video-signals", A.token, { callId, receiverId: B.id, type: "script", payload: "{}" })).status, 400);
  assert.deepEqual(await ok("GET", `/api/video-signals/${callId}`, C.token), []);

  await ok("PUT", `/api/video-calls/${callId}/status`, B.token, { status: "connected" });
  const inbox = await ok("GET", `/api/video-signals/${callId}`, B.token);
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].type, "offer");
  assert.deepEqual(await ok("GET", `/api/video-signals/${callId}`, B.token), [], "signals are read once");
  await ok("POST", "/api/video-signals", B.token, { callId, receiverId: A.id, type: "answer", payload: JSON.stringify({ sdp: "v=0" }) });
  assert.equal((await ok("GET", `/api/video-signals/${callId}`, A.token))[0].type, "answer");
  assert.equal((await ok("GET", "/api/video-calls/active", A.token)).call.status, "connected");

  await ok("PUT", `/api/video-calls/${callId}/status`, A.token, { status: "completed" });
  assert.equal((await ok("GET", `/api/video-calls/${callId}`, B.token)).status, "completed");
  assert.equal((await call("POST", "/api/video-signals", A.token, { callId, receiverId: B.id, type: "offer", payload: "{}" })).status, 409, "no signals after the call ends");
});

test("vault: documents can be renamed by their owner only, and list their size", async () => {
  const doc = await ok("POST", "/api/documents", A.token, { title: "ID", category: "ID", file_name: "id.png", file_type: "image/png", file_data: "aGVsbG8=" });
  assert.equal((await call("PUT", `/api/documents/${doc.id}`, B.token, { title: "mine now" })).status, 404, "another member can't rename it");
  await ok("PUT", `/api/documents/${doc.id}`, A.token, { title: "State ID", category: "Identification" });
  const [listed] = await ok("GET", "/api/documents", A.token);
  assert.equal(listed.title, "State ID");
  assert.equal(listed.category, "Identification");
  assert.equal(listed.file_size, 8);
  assert.equal((await call("PUT", `/api/documents/${doc.id}`, A.token, { title: "" })).status, 400);
});

test("AI guide answers 503 when Gemini isn't set up, and checks its input", async () => {
  assert.equal((await call("POST", "/api/ai/chat", A.token, { messages: [] })).status, 400);
  const r = await call("POST", "/api/ai/chat", A.token, { messages: [{ role: "user", text: "Where are jobs?" }], activeTab: "yard" });
  assert.equal(r.status, 503);
});
