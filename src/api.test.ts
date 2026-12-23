// End-to-end check of the API on an in-memory Postgres (PGlite).
// Starts the real server.ts in production mode and calls each module's routes,
// so every converted query runs at least once against real Postgres.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3900 + Math.floor(Math.random() * 500);
const base = `http://127.0.0.1:${PORT}`;
let server: ChildProcess;
let log = "";

before(async () => {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production", DB_DRIVER: "pglite", PORT: String(PORT) };
  delete env.DATABASE_URL;
  server = spawn(process.execPath, ["--import", "tsx", "server.ts"], { cwd: root, env });
  server.stdout?.on("data", (d) => (log += d));
  server.stderr?.on("data", (d) => (log += d));
  for (let i = 0; i < 450; i++) { // up to 90s: parallel PGlite startup is slow on small CI runners
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start:\n${log}`);
});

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
  return { status: res.status, data, headers: res.headers };
}

async function ok(method: string, url: string, token?: string, body?: unknown) {
  const r = await call(method, url, token, body);
  assert.ok(r.status < 300, `${method} ${url} -> ${r.status} ${JSON.stringify(r.data)}\n${log.slice(-2000)}`);
  return r.data;
}
test("every module works on Postgres", async () => {
  // Auth
  const a = await ok("POST", "/api/auth/register", undefined, { username: "alex", email: "alex@example.com", password: "password-1", facility: "North", location: "Denver", bio: "a" });
  const b = await ok("POST", "/api/auth/register", undefined, { username: "blair", email: "blair@example.com", password: "password-2", facility: "North", location: "Denver" });
  const dup = await call("POST", "/api/auth/register", undefined, { username: "alex", password: "password-3" });
  assert.equal(dup.status, 400);
  const login = await ok("POST", "/api/auth/login", undefined, { username: "alex", password: "password-1" });
  const A = login.token as string;
  const B = b.token as string;
  // Contact and posting need 18+ and the terms on record.
  assert.equal((await ok("GET", "/api/auth/me", A)).user.agreements_needed, true);
  assert.equal((await call("POST", "/api/connections", A, { receiverId: b.user.id })).data.code, "agreements_required");
  assert.equal((await call("POST", "/api/me/agreements", A, { adult: true, terms: false })).status, 400);
  await ok("POST", "/api/me/agreements", A, { adult: true, terms: true });
  await ok("POST", "/api/me/agreements", B, { adult: true, terms: true });
  assert.equal((await ok("GET", "/api/auth/me", A)).user.agreements_needed, false);
  assert.equal((await ok("GET", "/api/auth/me", A)).user.username, "alex");
  assert.equal((await call("GET", "/api/auth/me", "nope")).status, 401);

  // Profile and people
  await ok("PUT", "/api/users/profile", A, { history: "North", location: "Denver", bio: "hi", hide_location: true });
  assert.equal((await ok("GET", "/api/users/profile", A)).hide_location, 1);
  const people = await ok("GET", "/api/users", B);
  assert.equal(people.length, 1);
  assert.equal(people[0].location, "Hidden");

  // Connections
  await ok("POST", "/api/connections", A, { receiverId: b.user.id });
  await ok("POST", "/api/connections", A, { receiverId: b.user.id }); // second one is a no-op
  assert.deepEqual(await ok("GET", "/api/connections", A), [b.user.id]);
  await ok("DELETE", `/api/connections/${b.user.id}`, A);
  assert.deepEqual(await ok("GET", "/api/connections", A), []);

  // Jobs, applications, legal cases, housing
  await ok("POST", "/api/jobs", A, { title: "Cook", company: "Diner", is_felony_friendly: true });
  assert.equal((await ok("GET", "/api/jobs", B)).length, 1);
  const app1 = await ok("POST", "/api/job-applications", A, { company: "Diner", position: "Cook" });
  await ok("PUT", `/api/job-applications/${app1.id}`, A, { company: "Diner", position: "Cook", date_applied: "2026-11-30", status: "interview", notes: "" });
  assert.equal((await ok("GET", "/api/job-applications", A))[0].status, "interview");
  await ok("DELETE", `/api/job-applications/${app1.id}`, A);
  const lc = await ok("POST", "/api/legal-cases", A, { case_number: "1" });
  await ok("PUT", `/api/legal-cases/${lc.id}`, A, { case_number: "2", court: "c", status: "closed" });
  assert.equal((await ok("GET", "/api/legal-cases", A))[0].case_number, "2");
  await ok("DELETE", `/api/legal-cases/${lc.id}`, A);
  await ok("POST", "/api/housing", A, { name: "House" });
  assert.equal((await ok("GET", "/api/housing", B))[0].name, "House");

  // Vault
  const doc = await ok("POST", "/api/documents", A, { title: "ID", file_name: "id.png", file_type: "image/png", file_data: "aGVsbG8=" });
  assert.equal((await ok("GET", "/api/documents", A))[0].file_name, "id.png");
  assert.equal((await ok("GET", `/api/documents/${doc.id}/download`, A)).file_data, "aGVsbG8=");
  assert.equal((await call("GET", `/api/documents/${doc.id}/download`, B)).status, 404);
  await ok("DELETE", `/api/documents/${doc.id}`, A);

  // Mentorship
  await ok("PUT", "/api/users/mentor-status", B, { is_mentor: true });
  assert.equal((await ok("GET", "/api/mentors", A)).length, 1);
  await ok("POST", "/api/mentorships/request", A, { mentorId: b.user.id, message: "please" });
  assert.equal((await call("POST", "/api/mentorships/request", A, { mentorId: b.user.id })).status, 400);
  const ms = await ok("GET", "/api/mentorships", B);
  assert.equal(ms[0].mentee_name, "alex");
  await ok("PUT", `/api/mentorships/${ms[0].id}/status`, B, { status: "active" });

  // Kites (the mentorship request above sent the first one)
  await ok("POST", "/api/kites", B, { receiverId: a.user.id, content: "second" });
  await ok("POST", "/api/kites", A, { receiverId: b.user.id, content: "third" });
  const convos = await ok("GET", "/api/kites/conversations", B);
  assert.equal(convos.length, 1);
  assert.equal(convos[0].other_user_name, "alex");
  assert.equal(convos[0].last_message, "third");
  assert.equal(convos[0].unread_count, 2);
  const thread = await ok("GET", `/api/kites/thread/${a.user.id}`, B);
  assert.deepEqual(thread.map((k: any) => k.content), ["please", "second", "third"]);
  await ok("POST", `/api/kites/read/${a.user.id}`, B);
  assert.equal((await ok("GET", "/api/kites/conversations", B))[0].unread_count, 0);
  assert.equal((await ok("GET", "/api/kites", B))[0].from, "alex");

  // Parole officers and case tracker
  const po = await ok("POST", "/api/parole-officers", A, { name: "Officer K" });
  assert.equal((await ok("GET", "/api/parole-officers", A)).length, 1);
  await ok("DELETE", `/api/parole-officers/${po.officer.id}`, A);
  const ev = await ok("POST", "/api/cases", A, { title: "Hearing", event_date: "2026-12-01" });
  assert.equal(ev.category, "General");
  assert.equal((await ok("GET", "/api/cases", A))[0].title, "Hearing");
  await ok("DELETE", `/api/cases/${ev.id}`, A);

  // Forum
  const t = await ok("POST", "/api/threads", A, { title: "T", content: "C" });
  await ok("POST", `/api/threads/${t.id}/replies`, B, { content: "R" });
  assert.equal((await ok("GET", "/api/threads", A))[0].reply_count, 1);
  const full = await ok("GET", `/api/threads/${t.id}`, B);
  assert.equal(full.thread.author_location, "Hidden");
  assert.equal(full.replies[0].author_name, "blair");
  await ok("POST", `/api/threads/${t.id}/flag`, B);
  await ok("POST", `/api/replies/${full.replies[0].id}/flag`, A);

  // Search
  const found = await ok("GET", "/api/search?q=COOK", B);
  assert.equal(found.jobs.length, 1); // ILIKE keeps search case-insensitive

  // Notifications
  const notifs = await ok("GET", "/api/notifications", B);
  assert.ok(notifs.length >= 3);
  await ok("PUT", `/api/notifications/${notifs[0].id}/read`, B);
  await ok("PUT", "/api/notifications/read-all", B);
  assert.ok((await ok("GET", "/api/notifications", B)).every((n: any) => n.is_read === 1));

  // Admin routes stay closed to ordinary members (their queries are checked in db.test.ts)
  assert.equal((await call("GET", "/api/admin/users", A)).status, 403);
  assert.equal((await call("GET", "/api/admin/stats", A)).status, 403);

  // Password reset and logout
  await ok("POST", "/api/auth/forgot-password", undefined, { email: "alex@example.com" });
  const badReset = await call("POST", "/api/auth/reset-password", undefined, { token: "bad", newPassword: "password-9" });
  assert.equal(badReset.status, 400);
  // Reset is behind the auth rate limiter, like login/register/forgot-password.
  assert.ok(badReset.headers.get("ratelimit-limit") || badReset.headers.get("ratelimit") || badReset.headers.get("x-ratelimit-limit"));
  assert.equal((await call("POST", "/api/auth/reset-password", undefined, { newPassword: "password-9" })).status, 400);
  assert.equal((await call("POST", "/api/auth/reset-password", undefined, { token: "bad", newPassword: "short" })).status, 400);
  assert.equal((await call("POST", "/api/auth/reset-password", undefined, { token: "bad", newPassword: "x".repeat(1025) })).status, 400);
  await ok("POST", "/api/auth/logout", A);
  assert.equal((await call("GET", "/api/auth/me", A)).status, 401);
});

test("the Android app's origin gets CORS headers and other sites don't", async () => {
  const pre = await fetch(`${base}/api/auth/me`, {
    method: "OPTIONS",
    headers: { origin: "https://localhost", "access-control-request-method": "GET", "access-control-request-headers": "authorization" },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "https://localhost");
  assert.match(pre.headers.get("access-control-allow-headers") || "", /Authorization/);
  assert.equal(pre.headers.get("access-control-allow-credentials"), null);
  const other = await fetch(`${base}/api/health`, { headers: { origin: "https://evil.example" } });
  assert.equal(other.headers.get("access-control-allow-origin"), null);
});
