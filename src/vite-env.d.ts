/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ON_VERCEL: boolean;
  /** Android app only: the live server the app calls (see .env.android). */
  readonly VITE_API_URL?: string;
  readonly VITE_NEON_AUTH_URL?: string;
}
