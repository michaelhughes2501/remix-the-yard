# Android app (Google Play)

The Android app is the website, built into the app with Capacitor 9 and served
inside the phone from `https://localhost`. It calls the live API at
`https://remix-the-yard.onrender.com` with the member's Neon Auth token.

- App id: `com.feloniousapps.theyard` (can't change after the first Play upload)
- App name: The Yard
- Target SDK 36, min SDK 24, backups off
- Permissions: internet, and foreground location (service map, Safe Walk). No background location.
- Build settings: `.env.android` (`VITE_API_URL`, `VITE_NEON_AUTH_URL`)
- `src/lib/api-base.ts` sends every `fetch('/api/...')` to `VITE_API_URL` in the app; on the website it does nothing.

## Before the first build

1. Neon Auth must trust the app's origin: add `https://localhost` to The Yard's
   Neon Auth trusted domains (next to `https://remix-the-yard.onrender.com`).
   Without it, sign-in fails in the app.
2. The live server must be on a version with the Android CORS list
   (`APP_ORIGINS` in `server.ts`), which `master` has after this change merges.
3. Put the upload key in `android/`: the keystore file and `keystore.properties`
   (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`). Both are
   git-ignored; never commit them, and back them up somewhere safe.
   No keystore yet? Generate one on your PC (JDK 21's keytool), from `android/`:

   ```bat
   keytool -genkeypair -v -keystore upload-keystore.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
   ```

   Then create `android/keystore.properties`:

   ```properties
   storeFile=upload-keystore.jks
   storePassword=<the password you just set>
   keyAlias=upload
   keyPassword=<same or the key password you set>
   ```

   Back up the .jks and passwords outside the repo (password manager + a
   second copy). Losing them means asking Google to reset the upload key.
4. Google Maps key: in Google Cloud Console > APIs & Services > Credentials,
   open the Maps browser key and set Application restrictions to HTTP
   referrers with both `https://remix-the-yard.onrender.com/*` and
   `https://localhost/*` (the app's origin). API restrictions: Maps
   JavaScript API + Places API only. Without the localhost referrer the
   in-app map shows its "not available" state instead of live results.

## Build the signed bundle

Needs Android Studio (Android SDK platform 36) and JDK 21.

```bash
npm ci
npm run app:bundle                # versionCode 1, versionName 1.0.0
npm run app:bundle -- 2 1.0.1     # every later upload needs a higher versionCode
```

Bundle: `android/app/build/outputs/bundle/release/app-release.aab`

## Icons and splash

Source art is in `assets/` (made from `public/icon-512.png`, the kite). Regenerate with:

```bash
npx @capacitor/assets generate --android --iconBackgroundColor '#1B1B1B' --splashBackgroundColor '#1B1B1B'
```

## Known limits in the app

- The service map needs the Maps key to allow `https://localhost/*` (step 4
  above). Until then the app shows an honest "map not available" state — no
  demo providers are ever shown as real results.
- The installable-website service worker is off in the app (Capacitor serves the files).

## Device test before upload

Install the release build (or `npx cap run android` for a debug pass) and check:
sign-in (Neon Auth from `https://localhost`), report/block a member, account
deletion path, Safe Walk location prompt, service map live results, and
password reset from the sign-in screen.
