import { test } from "node:test";
import assert from "node:assert/strict";
import { emailConfig, passwordResetEmail, sendPasswordResetEmail } from "./email.ts";

test("email is off until RESEND_API_KEY and EMAIL_FROM are set", () => {
  assert.equal(emailConfig({}), null);
  assert.equal(emailConfig({ RESEND_API_KEY: "k" }), null);
  assert.equal(emailConfig({ EMAIL_FROM: "The Yard <no-reply@example.org>" }), null);
  const cfg = emailConfig({
    RESEND_API_KEY: "k",
    EMAIL_FROM: "The Yard <no-reply@example.org>",
    APP_URL: "https://remix-the-yard.onrender.com/",
  });
  assert.equal(cfg?.appUrl, "https://remix-the-yard.onrender.com");
});

test("reset email carries the ?token= link the sign-in screen reads", () => {
  const cfg = emailConfig({ RESEND_API_KEY: "k", EMAIL_FROM: "f@example.org", APP_URL: "https://example.org" })!;
  const mail = passwordResetEmail(cfg, "abc123");
  assert.match(mail.text, /https:\/\/example\.org\/\?token=abc123/);
  assert.match(mail.text, /ignore this email/);
});

test("send posts to Resend with the key in the header, not the body", async () => {
  const cfg = emailConfig({ RESEND_API_KEY: "secret-key", EMAIL_FROM: "f@example.org", APP_URL: "https://example.org" })!;
  let seen: any = null;
  const ok = await sendPasswordResetEmail(cfg, "member@example.org", "tok", async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200 };
  });
  assert.equal(ok, true);
  assert.equal(seen.url, "https://api.resend.com/emails");
  assert.equal(seen.init.headers.Authorization, "Bearer secret-key");
  assert.ok(!seen.init.body.includes("secret-key"));
  const body = JSON.parse(seen.init.body);
  assert.deepEqual(body.to, ["member@example.org"]);
});

test("provider failure returns false instead of throwing", async () => {
  const cfg = emailConfig({ RESEND_API_KEY: "k", EMAIL_FROM: "f@example.org" })!;
  assert.equal(await sendPasswordResetEmail(cfg, "m@example.org", "t", async () => ({ ok: false, status: 422 })), false);
  assert.equal(
    await sendPasswordResetEmail(cfg, "m@example.org", "t", async () => {
      throw new Error("network down");
    }),
    false,
  );
});
