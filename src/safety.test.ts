// End-to-end check of the member-safety features Google Play asks for:
// 18+ and terms, blocking, reports (members, kites, posts, calls, AI replies)
// and self-service account deletion, on PGlite.
// Run with: npm test
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 5600 + Math.floor(Math.random() * 300);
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

before(async () => {
  await startServer();
  A = await member("ari");
  B = await member("bex");
  C = await member("cal");
});

test("blocking hides members from each other and stops contact", async () => {
  await ok("POST", "/api/kites", B.token, { receiverId: A.id, content: "hello" });
  await ok("POST", "/api/connections", A.token, { receiverId: B.id });
  assert.equal((await ok("GET", "/api/kites/conversations", A.token)).length, 1);

  assert.equal((await call("POST", "/api/blocks", A.token, { userId: A.id })).status, 400);
  await ok("POST", "/api/blocks", A.token, { userId: B.id });
  assert.deepEqual((await ok("GET", "/api/blocks", A.token)).map((b: any) => b.id), [B.id]);

  // Neither side sees the other, and the connection is gone.
  assert.ok(!(await ok("GET", "/api/users", A.token)).some((u: any) => u.id === B.id));
  assert.ok(!(await ok("GET", "/api/users", B.token)).some((u: any) => u.id === A.id));
  assert.deepEqual(await ok("GET", "/api/connections", A.token), []);
  assert.equal((await ok("GET", "/api/kites/conversations", A.token)).length, 0);
  assert.deepEqual(await ok("GET", `/api/kites/thread/${B.id}`, A.token), []);
  assert.equal((await ok("GET", "/api/kites", A.token)).length, 0);

  // Neither side can reach the other.
  assert.equal((await call("POST", "/api/kites", B.token, { receiverId: A.id, content: "again" })).status, 403);
  assert.equal((await call("POST", "/api/kites", A.token, { receiverId: B.id, content: "hi" })).status, 403);
  assert.equal((await call("POST", "/api/connections", B.token, { receiverId: A.id })).status, 403);
  assert.equal((await call("POST", "/api/video-calls", B.token, { receiverId: A.id })).status, 403);
  // Others are not affected.
  await ok("POST", "/api/kites", C.token, { receiverId: A.id, content: "hey" });

  await ok("DELETE", `/api/blocks/${B.id}`, A.token);
  assert.ok((await ok("GET", "/api/users", A.token)).some((u: any) => u.id === B.id));
  await ok("POST", "/api/kites", B.token, { receiverId: A.id, content: "back" });
});

test("reports work out who they are about and can block in the same step", async () => {
  // A kite can be reported only by the member who received it.
  const kite = (await ok("GET", "/api/kites", A.token)).find((k: any) => k.sender_id === C.id);
  assert.equal((await call("POST", "/api/reports", B.token, { targetType: "kite", targetId: kite.id, reason: "harassment" })).status, 404);
  assert.equal((await call("POST", "/api/reports", A.token, { targetType: "kite", targetId: kite.id, reason: "made_up" })).status, 400);
  const r = await ok("POST", "/api/reports", A.token, { targetType: "kite", targetId: kite.id, reason: "harassment", details: "keeps messaging", block: true });
  assert.equal(r.blocked, true);
  assert.ok((await ok("GET", "/api/blocks", A.token)).some((b: any) => b.id === C.id));

  // A member report.
  await ok("POST", "/api/reports", B.token, { targetType: "member", reportedUserId: C.id, reason: "scam" });
  assert.equal((await call("POST", "/api/reports", B.token, { targetType: "member", reportedUserId: B.id, reason: "scam" })).status, 400);

  // A forum post.
  const thread = await ok("POST", "/api/threads", C.token, { title: "Hi all", content: "first post", category: "general" });
  const threadId = thread.id ?? thread.thread?.id ?? (await ok("GET", "/api/threads", B.token)).find((t: any) => t.title === "Hi all")?.id;
  await ok("POST", "/api/reports", B.token, { targetType: "thread", targetId: threadId, reason: "spam" });

  // An AI reply needs the reply's text.
  assert.equal((await call("POST", "/api/reports", A.token, { targetType: "ai_reply", reason: "harmful_ai_reply" })).status, 400);
  await ok("POST", "/api/reports", A.token, { targetType: "ai_reply", reason: "harmful_ai_reply", details: "The assistant told me to skip my parole check-in." });

  // Members who are not moderators can't read the queue.
  assert.equal((await call("GET", "/api/admin/reports", A.token)).status, 403);
});

test("members can delete their own account", async () => {
  const D = await member("dee");
  await ok("POST", "/api/kites", D.token, { receiverId: A.id, content: "bye soon" });
  await ok("POST", "/api/reports", D.token, { targetType: "member", reportedUserId: B.id, reason: "spam" });
  assert.equal((await call("DELETE", "/api/account", D.token, {})).status, 400);
  await ok("DELETE", "/api/account", D.token, { confirm: "DELETE" });
  assert.equal((await call("GET", "/api/auth/me", D.token)).status, 401);
  assert.ok(!(await ok("GET", "/api/users", A.token)).some((u: any) => u.id === D.id));
  assert.ok(!(await ok("GET", "/api/kites", A.token)).some((k: any) => k.sender_id === D.id));
  // The username is free again.
  await ok("POST", "/api/auth/register", undefined, { username: "dee", email: "dee2@example.com", password: "pw-dee-2" });
});
