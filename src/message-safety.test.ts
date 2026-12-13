import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeScam } from "./lib/message-safety.ts";

test("flags common money and off-app scam asks", () => {
  for (const t of [
    "Can you send me money for the bus?",
    "text me on WhatsApp instead",
    "just cashapp me $50",
    "buy a steam card and send the code",
    "there's a small processing fee to release it",
    "what's your bank account number",
  ]) assert.equal(looksLikeScam(t), true, t);
});

test("leaves ordinary kites alone", () => {
  for (const t of ["", "   ", "See you on the yard at 3", "Got the job! Starting Monday.", "Need a ride to my PO meeting?"])
    assert.equal(looksLikeScam(t), false, t);
  assert.equal(looksLikeScam(undefined), false);
});
