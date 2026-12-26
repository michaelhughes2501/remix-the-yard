# Observability, monetization & BigQuery — The Yard (Dec 15, 2026)

## Crashlytics + Google Analytics (wired repo-side, env/config-gated)

- Dec 25, 2026 version update: google-services plugin 4.6.0, Firebase BoM 35.3.0, Crashlytics Gradle plugin 3.0.8 (already current). Conditional gating on private `google-services.json` unchanged (never commit it); ads remain OFF. Before a telemetry-enabled submission: declare Crash logs + Diagnostics (and app interactions for Analytics) in Play Data safety, keep privacy disclosure matching, and force a test crash in a release build to confirm it appears in Crashlytics.
- Android: `android/app/build.gradle` applies google-services + Crashlytics
  plugins and Firebase Crashlytics/Analytics deps ONLY if
  `android/app/google-services.json` exists. Without it the build is unchanged.
- Web: `initTelemetry()` loads the GA4 tag only if `VITE_GA_MEASUREMENT_ID`
  is set at build time. Off by default. Pageviews only; never send crisis,
  health, legal, message or other sensitive content as events.
- Firebase web SDK + Vercel Analytics/Speed Insights already in dependencies; Neon (DB/auth) + Render hosting. GA4/Crashlytics additive, off until configured.

### Owner console steps (exact)
1. Firebase console > create/select the shared FeloniousApps project (one
   project for the batch, separate Android app per package id is recommended:
   shared BigQuery/GA4 reporting, per-app crash separation).
2. Add Android app with package id `com.feloniousapps.theyard`; register upload-key SHA-1 and,
   after first upload, Play app-signing SHA-1 (Play Console > App integrity).
3. Download `google-services.json` into `android/app/` (gitignored, never commit).
4. Enable Crashlytics in the Firebase console for the app; build a release
   AAB, install it, force a test crash, confirm it appears in Crashlytics.
5. GA4: Firebase Analytics auto-creates/links a GA4 property; for the website
   create a GA4 web stream and set `VITE_GA_MEASUREMENT_ID` in the host env
   (Render/Vercel), then redeploy. Verify in GA4 Realtime.
6. Before submitting a build with these enabled, update Play Data safety
   (crash logs + app interactions/diagnostics collected, not shared for ads)
   and confirm the privacy policy disclosure matches.

## Monetization: AdMob ads (scaffolded Dec 22, 2026, OFF by default)
Michael chose ads (any format) plus messaging. Scaffolding is in
`src/lib/ads.ts` + `src/components/AdBanner.tsx`; nothing shows until every
owner step below is done. No ad IDs exist in the repo and none were invented.
- Formats: banner (wired into App on allowlisted tabs only), interstitial
  (3-minute cap, call only at a natural break), rewarded / rewarded
  interstitial (opt-in only, not auto-triggered; no reward economy defined
  yet — a reward must never gate crisis help, report/block or deletion),
  app-open. Native: `VITE_ADMOB_NATIVE_ID` is reserved config only — the
  community AdMob plugin has no native format, so `showNativeAd()` returns
  unsupported instead of faking a view; native needs a native-ads plugin or
  custom Android code.
- Env gate (build-time, empty = disabled): `VITE_ADMOB_APP_ID`,
  `VITE_ADMOB_BANNER_ID`, `VITE_ADMOB_INTERSTITIAL_ID`,
  `VITE_ADMOB_REWARDED_ID`, `VITE_ADMOB_REWARDED_INTERSTITIAL_ID`,
  `VITE_ADMOB_APP_OPEN_ID`, `VITE_ADMOB_NATIVE_ID`. Malformed IDs disable
  that format. Set real IDs in the build env, never commit them.
- Ad-free always: mental-health, help, safe-walk, kites (messaging),
  ai-guide, checkin, parole, cases, vault, resources, mentorship, yard,
  tools, profile, admin. Allowlist: opportunities, forum, achievements,
  calendar. The banner hides on every other tab.
- UMP consent: `initializeAds()` requests consent info first, shows the
  consent form when REQUIRED, and only initializes/requests ads when
  `canRequestAds` is true. Any consent failure = no ads (fail closed).
  `showAdPrivacyOptions()` exposes the UMP privacy-options form.
- Play Billing / Stripe note unchanged: digital goods in-app belong on Play
  Billing; Stripe web-only, never linked from the app to evade Play Billing.

### Owner steps to turn ads on (exact, in order)
1. Create the AdMob account/app for `com.feloniousapps.theyard`; create ad
   units (banner, interstitial, rewarded, etc.); link AdMob to the Play app;
   complete app-ads.txt / seller verification if AdMob asks.
2. In AdMob > Privacy & messaging, create the GDPR/UMP consent message (and
   US state messages) for the app — consent cannot work without it.
3. Install the native plugin matched to Capacitor 9:
   `npm install @capacitor-community/admob@<version supporting Capacitor 9>`
   then `npx cap sync android`. Verify the version's peer range first; do
   not force an incompatible major.
4. Add the AdMob app-ID meta-data inside `<application>` in
   `android/app/src/main/AndroidManifest.xml` (exact snippet is commented
   there) with the real app ID. Never ship a placeholder ID.
5. Set the `VITE_ADMOB_*` IDs in the Android build env, rebuild, and device-
   test every format + the consent form (EEA debug geography) + that crisis/
   support/messaging tabs show no banner.
6. Before submitting an ads-enabled build: Play Console ads declaration =
   contains ads; Data safety add Device or other IDs (advertising ID)
   collected/shared for advertising, plus app interactions/diagnostics per
   AdMob's data disclosure; confirm the live privacy policy (already updated
   Dec 22, 2026) and store listing no longer say "no ads".

## Messaging + FCM push (audited Dec 22, 2026)
- In-app messaging already existed: Kites UI, `/api/kites*` (requireAuth;
  thread/read/conversations scoped to the signed-in member), agreements gate
  on send, block hides both sides and stops kites/calls/connections, report
  flow (SafetyActions) into the moderator queue (`/api/reports`,
  `/api/admin/reports`), scam warning in-thread. Dec 22 hardening: kite send
  validates content (1-4000 chars), rejects self-send and missing/suspended
  receivers; mentorship requests now respect blocks.
- FCM push scaffolded, OFF by default: client `src/lib/push.ts` registers
  only when `VITE_PUSH_ENABLED=true` and `@capacitor/push-notifications` is
  in the build; token saved per member via `POST/DELETE /api/push/tokens`
  (migration `007_push_tokens.sql`, cascade-deleted with the account).
  Server `src/push-send.ts` sends a generic "new kite" notice (no message
  content, no sender name) only when `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`,
  `FCM_PRIVATE_KEY` are set on the server; dead tokens are pruned. Push
  failure never fails sending a kite.
- Owner steps: install `@capacitor/push-notifications` (Capacitor 9 match),
  `npx cap sync android`, place the clean project's `google-services.json`
  in `android/app/`, set `VITE_PUSH_ENABLED=true` in the Android build,
  create a service-account key in the clean Firebase project and set the
  three `FCM_*` server env vars on Render, run `npm run migrate`, then
  device-test permission prompt + kite push + token cleanup on logout/
  account deletion. Data safety: declare the push token under Device or
  other IDs / app functionality when push ships.

## BigQuery (no client SDK)
1. Use the Google Cloud project behind the Firebase project (enable billing
   only if exceeding free tier).
2. GA4 Admin > Product links > BigQuery links > link the property; choose
   **daily export** (cheaper; streaming export can incur cost).
3. Firebase console > Project settings > Integrations > BigQuery: enable
   Crashlytics export if wanted (optional).
4. Cost note: BigQuery free tier covers 10 GB storage + 1 TB queries/month;
   daily GA4 export for an app this size should stay inside it. Set a billing
   budget alert anyway.
5. Shared vs separate: one shared Firebase/GA4 project for the five-app batch
   (one BigQuery dataset family, cross-app reporting) with a separate Android
   app + GA4 stream per app. Split only if an app gets its own org/owner.
