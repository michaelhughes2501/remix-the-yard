// Wraps the built website as The Yard's Android app (see MOBILE.md).
// `npm run app:bundle` builds the site with .env.android, syncs it into
// android/ and makes the signed Google Play bundle.
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.feloniousapps.theyard',
  appName: 'The Yard',
  webDir: 'dist',
  // The app is served from https://localhost; the server's CORS list and Neon
  // Auth's trusted domains must both include it.
  server: { androidScheme: 'https' },
};

export default config;
