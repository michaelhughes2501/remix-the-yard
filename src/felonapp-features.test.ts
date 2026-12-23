// End-to-end check of the features folded in from felonapp (court dates and
// cellies), on PGlite, plus the input checks behind them.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { isCalendarDate, daysUntil, parseCourtDate } from "./felonapp-features.ts";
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
  A = await member("fay");
  B = await member("gus");
  C = await member("hal");
});


test("court date input checks", () => {
  assert.equal(isCalendarDate("2026-02-28"), true);
  assert.equal(isCalendarDate("2026-02-31"), false);
  assert.equal(isCalendarDate("12/01/2026"), false);
  assert.equal(daysUntil("2026-12-20", "2026-12-13"), 7);
  assert.equal(daysUntil("2026-12-10", "2026-12-13"), -3);
  assert.ok("error" in parseCourtDate({ title: "Arraignment", court_name: "County", date: "2026-13-01" }));
  assert.ok("error" in parseCourtDate({ title: "Arraignment", court_name: "County", date: "2026-12-20", time: "25:00" }));
  assert.ok("error" in parseCourtDate({ title: "Arraignment", court_name: "County", date: "2026-12-20", status: "lost" }));
  const ok1 = parseCourtDate({ title: " Arraignment ", court_name: "County", date: "2026-12-20", time: "" });
  assert.ok("value" in ok1 && ok1.value.title === "Arraignment" && ok1.value.time === null && ok1.value.status === "scheduled");
});

test("court dates: owner only, tied to own cases, with countdown", async () => {
  assert.equal((await call("GET", "/api/court-dates")).status, 401);
  const kase = await ok("POST", "/api/legal-cases", A.token, { case_number: "CR-1", court: "County", status: "open" });
  const otherCase = await ok("POST", "/api/legal-cases", B.token, { case_number: "CR-2", court: "County", status: "open" });

  assert.equal((await call("POST", "/api/court-dates", A.token, { title: "Hearing", court_name: "County", date: "2026-02-31" })).status, 400);
  assert.equal((await call("POST", "/api/court-dates", A.token, { title: "Hearing", court_name: "County", date: day(5), legal_case_id: otherCase.id })).status, 404);

  const created = await ok("POST", "/api/court-dates", A.token, { title: "Hearing", court_name: "County", date: day(5), time: "09:30", legal_case_id: kase.id });
  assert.equal(created.days_until, 5);
  await ok("POST", "/api/court-dates", A.token, { title: "Status check", court_name: "County", date: day(2) });

  const mine = await ok("GET", "/api/court-dates", A.token);
  assert.deepEqual(mine.map((d: any) => d.title), ["Status check", "Hearing"]);
  const byCase = await ok("GET", `/api/court-dates?legal_case_id=${kase.id}`, A.token);
  assert.equal(byCase.length, 1);
  assert.equal((await ok("GET", "/api/court-dates", B.token)).length, 0);

  assert.equal((await call("PUT", `/api/court-dates/${created.id}`, B.token, { status: "attended" })).status, 404);
  const updated = await ok("PUT", `/api/court-dates/${created.id}`, A.token, { status: "attended" });
  assert.equal(updated.status, "attended");
  assert.equal(updated.title, "Hearing");

  assert.equal((await call("DELETE", `/api/court-dates/${created.id}`, B.token)).status, 404);
  await ok("DELETE", `/api/court-dates/${created.id}`, A.token);
  assert.equal((await ok("GET", "/api/court-dates", A.token)).length, 1);
});

test("cellies: only mutual connections, blocked members left out", async () => {
  await ok("POST", "/api/connections", A.token, { receiverId: B.id });
  let r = await ok("GET", "/api/cellies", A.token);
  assert.equal(r.cellies.length, 0);
  assert.equal(r.respectGiven, 1);

  await ok("POST", "/api/connections", B.token, { receiverId: A.id });
  await ok("POST", "/api/connections", C.token, { receiverId: A.id });
  r = await ok("GET", "/api/cellies", A.token);
  assert.deepEqual(r.cellies.map((c: any) => c.id), [B.id]);
  assert.equal(r.respectReceived, 2);
  assert.equal(r.cellies[0].email, undefined);
});
