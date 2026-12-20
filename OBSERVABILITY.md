# Observability, monetization & BigQuery — The Yard (Dec 15, 2026)

## Crashlytics + Google Analytics (wired repo-side, env/config-gated)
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

## Monetization assessment
- Recommendation: **Play Billing** for any future premium/subscription inside
  the Android app (Google requires it for digital goods sold in-app);
  **Stripe** only for web-side payments/donations outside the app (never link
  from the app to web checkout to evade Play Billing for digital goods);
  **AdMob not recommended** for this audience/surface.
- No SDK or IDs are wired: no ad unit, product, or price IDs exist yet and
  none were invented. Scaffolding stops at this assessment until Michael
  picks a model and creates the console products.
- Policy guardrails: no ads on crisis/support/safety surfaces; never paywall
  crisis help, safety/report/block, or account deletion; donations must go to
  a real registered org with accurate tax language (no placeholder org/EIN);
  if ads ever ship, declare the advertising ID in Data safety + privacy policy
  and complete Play's ads declaration.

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
