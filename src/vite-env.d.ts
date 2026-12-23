/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ON_VERCEL: boolean;
  /** Android app only: the live server the app calls (see .env.android). */
  readonly VITE_API_URL?: string;
  readonly VITE_NEON_AUTH_URL?: string;
  /** AdMob (Android only). Empty/unset = ads disabled. See src/lib/ads.ts. */
  readonly VITE_ADMOB_APP_ID?: string;
  readonly VITE_ADMOB_BANNER_ID?: string;
  readonly VITE_ADMOB_INTERSTITIAL_ID?: string;
  readonly VITE_ADMOB_REWARDED_ID?: string;
  readonly VITE_ADMOB_REWARDED_INTERSTITIAL_ID?: string;
  readonly VITE_ADMOB_APP_OPEN_ID?: string;
  readonly VITE_ADMOB_NATIVE_ID?: string;
  /** FCM push registration. Only "true" enables it. See src/lib/push.ts. */
  readonly VITE_PUSH_ENABLED?: string;
}
