// End-to-end check of the tools carried over from Google AI Connect: daily
// check-ins, parole check-ins, test logs, meetups, Safe Walk and achievements,
// on PGlite. Each one also checks that members only see what they should.
// Run with: npm test
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 6000 + Math.floor(Math.random() * 300);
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

async function member(username: string): Promise<Member> {
  const r = await ok("POST", "/api/auth/register", undefined, { username, email: `${username}@example.com`, password: `pw-${username}-1` });
  await ok("POST", "/api/me/agreements", r.token, { adult: true, terms: true });
  return { token: r.token, id: r.user.id };
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  await startServer();
  A = await member("ada");
  B = await member("ben");
  C = await member("cai");
});

test("daily check-ins: one per day, private, with streaks", async () => {
  assert.equal((await call("POST", "/api/checkins", A.token, { mood_score: 9 })).status, 400);
  await ok("POST", "/api/checkins", A.token, { date: day(-1), mood_score: 2, emotions: ["tired"] });
  const first = await ok("POST", "/api/checkins", A.token, { date: day(0), mood_score: 4, emotions: ["hopeful", "tired"], goals_data: [{ id: "g1", text: "Call PO", completed: true }], goal_progress: 50 });
  assert.equal(first.isNew, true);
  assert.equal(first.checkin.mood_label, "Hopeful");
  const again = await ok("POST", "/api/checkins", A.token, { date: day(0), mood_score: 5 });
  assert.equal(again.isNew, false);
  const { checkins, stats } = await ok("GET", `/api/checkins?today=${day(0)}`, A.token);
  assert.equal(checkins.length, 2);
  assert.equal(stats.currentStreak, 2);
  assert.equal(stats.checkedInToday, true);
  assert.deepEqual(checkins.find((c: any) => c.date === day(-1)).emotions, ["tired"]);
  // B can't see or change A's entries.
  assert.equal((await ok("GET", "/api/checkins", B.token)).checkins.length, 0);
  assert.equal((await call("PUT", `/api/checkins/${first.checkin.id}`, B.token, { mood_score: 1 })).status, 404);
  assert.equal((await call("DELETE", `/api/checkins/${first.checkin.id}`, B.token)).status, 404);
  await ok("DELETE", `/api/checkins/${first.checkin.id}`, A.token);
  assert.equal((await ok("GET", "/api/checkins/reflection-prompts", A.token)).prompts.length, 6);
});

test("parole check-ins and test logs are private and validated", async () => {
  const officer = (await ok("POST", "/api/parole-officers", A.token, { name: "Officer Diaz", agency: "CDOC", phone: "555-0100", district: "2", curfew_time: "22:00" })).officer;
  assert.equal(officer.curfew_time, "22:00");
  assert.equal((await call("POST", "/api/parole-checkins", A.token, { checkin_date: "next week", location: "Office" })).status, 400);
  const c = (await ok("POST", "/api/parole-checkins", A.token, { checkin_date: day(3), checkin_time: "10:30", location: "District office", officer_id: officer.id })).checkin;
  assert.equal(c.officer_name, "Officer Diaz");
  // Someone else's officer id isn't accepted as the officer.
  const other = (await ok("POST", "/api/parole-checkins", B.token, { checkin_date: day(3), location: "Kiosk", officer_id: officer.id })).checkin;
  assert.equal(other.officer_id, null);
  assert.equal((await call("PUT", `/api/parole-checkins/${c.id}/status`, B.token, { status: "missed" })).status, 404);
  await ok("PUT", `/api/parole-checkins/${c.id}/status`, A.token, { status: "completed" });
  assert.equal((await ok("GET", "/api/parole-checkins", A.token))[0].status, "completed");

  const log = (await ok("POST", "/api/ua-logs", A.token, { call_date: day(0), color_assigned: "Blue", was_called: true })).log;
  assert.equal(log.status, "scheduled");
  assert.equal((await call("PUT", `/api/ua-logs/${log.id}`, A.token, { status: "positive" })).status, 400);
  await ok("PUT", `/api/ua-logs/${log.id}`, A.token, { status: "completed_clean" });
  assert.equal((await ok("GET", "/api/ua-logs", B.token)).length, 0);
});

test("meetups: create, RSVP up to the limit, blocks hide them, only the creator removes", async () => {
  assert.equal((await call("POST", "/api/yard-meetups", A.token, { title: "Coffee", location_name: "Library", city: "Denver", state: "CO", meetup_date: day(-3), meetup_time: "10:00" })).status, 400);
  const { id } = await ok("POST", "/api/yard-meetups", A.token, { title: "Coffee", category: "coffee_fellowship", location_name: "Central Library", city: "Denver", state: "CO", meetup_date: day(2), meetup_time: "10:00", max_attendees: 2 });
  let list = await ok("GET", "/api/yard-meetups", B.token);
  assert.equal(list[0].attendee_count, 1);
  assert.equal(list[0].is_mine, false);
  assert.equal((await ok("POST", `/api/yard-meetups/${id}/rsvp`, B.token)).status, "rsvped");
  assert.equal((await call("POST", `/api/yard-meetups/${id}/rsvp`, C.token)).status, 409); // full
  assert.equal((await ok("POST", `/api/yard-meetups/${id}/rsvp`, B.token)).status, "cancelled");
  // Reports name the meetup's creator.
  await ok("POST", "/api/reports", B.token, { targetType: "meetup", targetId: id, reason: "scam" });
  // A block hides A's meetup from C.
  await ok("POST", "/api/blocks", C.token, { userId: A.id });
  assert.equal((await ok("GET", "/api/yard-meetups", C.token)).length, 0);
  assert.equal((await call("POST", `/api/yard-meetups/${id}/rsvp`, C.token)).status, 404);
  await ok("DELETE", `/api/blocks/${A.id}`, C.token);
  assert.equal((await call("DELETE", `/api/yard-meetups/${id}`, B.token)).status, 403);
  await ok("DELETE", `/api/yard-meetups/${id}`, A.token);
  list = await ok("GET", "/api/yard-meetups", B.token);
  assert.equal(list.length, 0);
});

test("Safe Walk: only the walker, their contact and moderators (for alerts) see it", async () => {
  await ok("POST", "/api/connections", A.token, { receiverId: B.id });
  assert.deepEqual((await ok("GET", "/api/safe-walk/contacts", A.token)).map((c: any) => c.id), [B.id]);
  assert.equal((await call("POST", "/api/safe-walk/start", A.token, { destination: "Home", eta_minutes: 0 })).status, 400);
  const s = (await ok("POST", "/api/safe-walk/start", A.token, { destination: "Home", eta_minutes: 20, contact_id: B.id, lat: 39.74, lng: -104.99 })).session;
  assert.equal(s.contact_name, "ben");
  assert.equal(s.breadcrumbs.length, 1);
  await ok("PUT", `/api/safe-walk/${s.id}/location`, A.token, { lat: 39.75, lng: -104.98 });
  assert.equal((await call("PUT", `/api/safe-walk/${s.id}/location`, B.token, { lat: 1, lng: 1 })).status, 404);
  // B (the contact) sees it; C doesn't.
  assert.equal((await ok("GET", "/api/safe-walk/monitoring", B.token)).length, 1);
  assert.equal((await ok("GET", `/api/safe-walk/${s.id}`, B.token)).current_lat, 39.75);
  assert.equal((await ok("GET", "/api/safe-walk/monitoring", C.token)).length, 0);
  assert.equal((await call("GET", `/api/safe-walk/${s.id}`, C.token)).status, 404);
  assert.ok((await ok("GET", "/api/notifications", B.token)).some((n: any) => /Safe Walk/.test(n.content)));
  assert.equal((await ok("PUT", `/api/safe-walk/${s.id}/extend`, A.token, { minutes: 10 })).newEta, 30);
  await ok("POST", `/api/safe-walk/${s.id}/alert`, A.token, { lat: 39.76, lng: -104.97 });
  assert.equal((await ok("GET", "/api/safe-walk/current", A.token)).status, "alert");
  await ok("PUT", `/api/safe-walk/${s.id}/arrive`, A.token);
  assert.equal(await ok("GET", "/api/safe-walk/current", A.token), null);
  assert.equal((await ok("GET", "/api/safe-walk/history", A.token)).length, 1);
  // A blocked member can't be picked as the contact.
  await ok("POST", "/api/blocks", C.token, { userId: A.id });
  assert.equal((await call("POST", "/api/safe-walk/start", A.token, { destination: "Work", contact_id: C.id })).status, 404);
});

test("achievements show only the member's own progress", async () => {
  const mine = await ok("GET", "/api/users/achievements", A.token);
  assert.equal(mine.stats.safe_walks_completed, 1);
  assert.ok(mine.badges.find((b: any) => b.id === "safe_arrival").unlocked);
  assert.equal(mine.stats.total_badges_available, mine.badges.length);
  // Asking for someone else's still answers with your own.
  const asB = await ok("GET", `/api/users/achievements?userId=${A.id}`, B.token);
  assert.equal(asB.stats.safe_walks_completed, 0);
  assert.equal(asB.stats.safe_walks_monitored, 1);
});
