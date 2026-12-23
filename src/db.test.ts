// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { toPositional, createDb } from "./db.ts";
import { neonAuthConfig } from "./neon-auth.ts";

test("toPositional numbers each ? and leaves quoted text alone", () => {
  assert.equal(toPositional("SELECT * FROM t WHERE a = ? AND b = ?"), "SELECT * FROM t WHERE a = $1 AND b = $2");
  assert.equal(toPositional("SELECT '?' AS q, \"x?\" FROM t WHERE c = ?"), "SELECT '?' AS q, \"x?\" FROM t WHERE c = $1");
});

test("production refuses to start without DATABASE_URL", async () => {
  await assert.rejects(() => createDb({}, true), /DATABASE_URL.*must be set/);
});

test("the schema has every table, and the admin queries run on Postgres", async () => {
  const db = await createDb({ DB_DRIVER: "pglite" }, true);
  try {
    const { n } = await db.get("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = 'public'");
    assert.equal(n, 37); // 27 + blocks and reports (004) + six tables from Google AI Connect (005) + court_dates (006) + push_tokens (007)
    await db.run("INSERT INTO users (id, username, email, is_admin) VALUES (?, ?, ?, 1), (?, ?, ?, 0)", ["m", "mod", "m@x", "u", "sam", "s@x"]);
    await db.run("INSERT INTO threads (id, author_id, title, content, is_flagged) VALUES ('t', 'u', 'T', 'C', 1)");
    await db.run("INSERT INTO replies (id, thread_id, author_id, content, is_flagged) VALUES ('r', 't', 'u', 'R', 1)");
    await db.run("INSERT INTO moderation_logs (id, moderator_id, action, target_type, target_id) VALUES ('l', 'm', 'suspend_user', 'user', 'u')");

    assert.equal((await db.get("SELECT COUNT(*) as count FROM users")).count, 2);
    const users = await db.all("SELECT id, username as name, email, created_at, is_admin, is_mentor, role, is_suspended FROM users ORDER BY created_at DESC");
    assert.match(users[0].created_at, /Z$/);
    const flaggedThreads = await db.all("SELECT t.id, t.title, t.content, t.category, t.timestamp, u.username as author_name, 'thread' as type FROM threads t JOIN users u ON t.author_id = u.id WHERE t.is_flagged = 1 ORDER BY t.timestamp DESC");
    const flaggedReplies = await db.all("SELECT r.id, r.content, r.timestamp, u.username as author_name, 'reply' as type, r.thread_id FROM replies r JOIN users u ON r.author_id = u.id WHERE r.is_flagged = 1 ORDER BY r.timestamp DESC");
    assert.equal(flaggedThreads[0].type, "thread");
    assert.equal(flaggedReplies[0].thread_id, "t");
    const logs = await db.all("SELECT l.*, u.username as moderator_name FROM moderation_logs l LEFT JOIN users u ON l.moderator_id = u.id ORDER BY l.timestamp DESC LIMIT 100");
    assert.equal(logs[0].moderator_name, "mod");

    // Deleting a member removes their rows and keeps the moderation log.
    const { changes } = await db.run("DELETE FROM users WHERE id = ?", ["m"]);
    assert.equal(changes, 1);
    assert.equal((await db.get("SELECT moderator_id FROM moderation_logs WHERE id = 'l'")).moderator_id, null);
    await db.run("DELETE FROM users WHERE id = ?", ["u"]);
    assert.equal((await db.get("SELECT COUNT(*) AS c FROM replies")).c, 0);
  } finally {
    await db.close();
  }
});

test("env fallback: REMIXYARD_DATABASE_URL counts as DATABASE_URL in production", async () => {
  // Pool creation does not connect, so an unreachable URL still proves the
  // prefixed name was picked up instead of the production refusal.
  const db = await createDb({ REMIXYARD_DATABASE_URL: "postgres://u:p@127.0.0.1:1/db" }, true);
  assert.equal(db.kind, "postgres");
  await db.close();
});

test("env fallback: REMIXYARD_NEON_AUTH_BASE_URL, plain name wins", () => {
  assert.equal(
    neonAuthConfig({ REMIXYARD_NEON_AUTH_BASE_URL: "https://auth.example/" })?.baseUrl,
    "https://auth.example",
  );
  assert.equal(
    neonAuthConfig({ NEON_AUTH_BASE_URL: "https://plain.example", REMIXYARD_NEON_AUTH_BASE_URL: "https://prefixed.example" })?.baseUrl,
    "https://plain.example",
  );
  assert.equal(neonAuthConfig({}), null);
});
