import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseAdConfig,
  isFormatConfigured,
  isAdAllowedOnTab,
  canRequestAdsAfterConsent,
  interstitialCapAllows,
  INTERSTITIAL_MIN_INTERVAL_MS,
} from "./lib/ads.ts";
import { pushEnabledFromEnv } from "./lib/push.ts";
import { fcmConfigFromEnv, buildFcmMessage, kitePushNotice } from "./push-send.ts";

// Synthetic format-valid IDs for parser tests only — never shipped config.
const APP = "ca-app-pub-1234567890123456~1234567890";
const UNIT = "ca-app-pub-1234567890123456/1234567890";

test("ads are disabled when env IDs are empty or malformed", () => {
  const empty = parseAdConfig({});
  assert.equal(empty.appId, "");
  for (const format of ["banner", "interstitial", "rewarded", "rewardedInterstitial", "appOpen", "native"] as const) {
    assert.equal(isFormatConfigured(empty, format), false, format);
  }
  const bad = parseAdConfig({ VITE_ADMOB_APP_ID: "your-app-id", VITE_ADMOB_BANNER_ID: "ca-app-pub-x/y" });
  assert.equal(isFormatConfigured(bad, "banner"), false);
  // A unit ID without an app ID is still disabled, and vice versa.
  assert.equal(isFormatConfigured(parseAdConfig({ VITE_ADMOB_BANNER_ID: UNIT }), "banner"), false);
  assert.equal(isFormatConfigured(parseAdConfig({ VITE_ADMOB_APP_ID: APP }), "banner"), false);
  const ok = parseAdConfig({ VITE_ADMOB_APP_ID: APP, VITE_ADMOB_BANNER_ID: UNIT });
  assert.equal(isFormatConfigured(ok, "banner"), true);
  assert.equal(isFormatConfigured(ok, "rewarded"), false);
});

test("crisis, support, safety and messaging tabs are ad-free", () => {
  for (const tab of [
    "mental-health", "help", "safe-walk", "kites", "ai-guide", "checkin",
    "parole", "cases", "vault", "resources", "mentorship", "yard", "tools",
    "profile", "admin", "expedition", "meetups", "progress", "workspace",
  ]) assert.equal(isAdAllowedOnTab(tab), false, tab);
  for (const tab of ["opportunities", "forum", "achievements", "calendar"]) {
    assert.equal(isAdAllowedOnTab(tab), true, tab);
  }
});

test("UMP consent fails closed", () => {
  assert.equal(canRequestAdsAfterConsent(null), false);
  assert.equal(canRequestAdsAfterConsent(undefined), false);
  assert.equal(canRequestAdsAfterConsent({ status: "REQUIRED" }), false);
  assert.equal(canRequestAdsAfterConsent({ status: "OBTAINED", canRequestAds: false }), false);
  assert.equal(canRequestAdsAfterConsent({ status: "OBTAINED", canRequestAds: true }), true);
  assert.equal(canRequestAdsAfterConsent({ status: "NOT_REQUIRED", canRequestAds: true }), true);
});

test("interstitial cap blocks back-to-back ads", () => {
  assert.equal(interstitialCapAllows(1_000_000, 0), true);
  assert.equal(interstitialCapAllows(1_000_000, 999_999), false);
  assert.equal(interstitialCapAllows(1_000_000 + INTERSTITIAL_MIN_INTERVAL_MS, 1_000_000), true);
});

test("push registration is off unless explicitly enabled", () => {
  assert.equal(pushEnabledFromEnv({}), false);
  assert.equal(pushEnabledFromEnv({ VITE_PUSH_ENABLED: "" }), false);
  assert.equal(pushEnabledFromEnv({ VITE_PUSH_ENABLED: "1" }), false);
  assert.equal(pushEnabledFromEnv({ VITE_PUSH_ENABLED: "true" }), true);
});

test("FCM server config is off unless fully set", () => {
  assert.equal(fcmConfigFromEnv({}), null);
  assert.equal(fcmConfigFromEnv({ FCM_PROJECT_ID: "p", FCM_CLIENT_EMAIL: "a@b" }), null);
  assert.equal(
    fcmConfigFromEnv({ FCM_PROJECT_ID: "p", FCM_CLIENT_EMAIL: "a@b", FCM_PRIVATE_KEY: "not-a-key" }),
    null,
  );
  const cfg = fcmConfigFromEnv({
    FCM_PROJECT_ID: "oakwood-feloniousapps",
    FCM_CLIENT_EMAIL: "svc@example.invalid",
    // Split fragments: synthetic fixture, not a real key; avoids secret scanners.
    FCM_PRIVATE_KEY: ["-----BEGIN", "PRIVATE KEY-----\\nabc\\n-----END", "PRIVATE KEY-----"].join(" "),
  });
  assert.equal(cfg?.projectId, "oakwood-feloniousapps");
  assert.ok(cfg?.privateKey.includes("\nabc\n"));
});

test("kite push payload carries no message content or sender", () => {
  const msg = buildFcmMessage("device-token", kitePushNotice()) as any;
  assert.equal(msg.message.token, "device-token");
  assert.equal(msg.message.data.link, "kites");
  const serialized = JSON.stringify(msg);
  assert.ok(!/sender|content|anonymous/i.test(serialized));
});
