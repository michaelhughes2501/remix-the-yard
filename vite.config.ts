import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss()],
    define: {
      // The Nearby Services map's browser key (a Maps JavaScript API key restricted
      // to this site's address). GOOGLE_MAPS_PLATFORM_KEY is the name the older app
      // used; VITE_GOOGLE_MAPS_PLATFORM_KEY works too. Nothing else from the
      // server's environment reaches the browser bundle.
      // Vercel serves /_vercel/insights and /_vercel/speed-insights only on its own
      // hosting, so the Analytics and SpeedInsights tags are rendered only in builds
      // made there (Vercel sets VERCEL=1). Elsewhere those script URLs don't exist.
      'import.meta.env.VITE_ON_VERCEL': JSON.stringify(process.env.VERCEL === '1'),
      // Neon Auth URL is public (the browser signs in against it). Vercel's
      // Neon integration only sets REMIXYARD_VITE_NEON_AUTH_URL, which Vite
      // would not expose. Map just this one public value at build time
      // instead of widening envPrefix to REMIXYARD_, which would make every
      // prefixed var (DATABASE_URL, PGPASSWORD, ...) embeddable in the
      // client bundle. Plain VITE_NEON_AUTH_URL wins (Render / local).
      'import.meta.env.VITE_NEON_AUTH_URL': JSON.stringify(
        process.env.VITE_NEON_AUTH_URL || process.env.REMIXYARD_VITE_NEON_AUTH_URL ||
        env.VITE_NEON_AUTH_URL || env.REMIXYARD_VITE_NEON_AUTH_URL || '',
      ),
      'process.env.GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(process.env.GOOGLE_MAPS_PLATFORM_KEY || env.GOOGLE_MAPS_PLATFORM_KEY || ''),
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          // Libraries every page loads get their own long-cached chunks, so the
          // app's entry chunk stays small and changes to app code don't bust them.
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              { name: 'vendor-auth', test: /node_modules[\\/](@neon[\\/]auth|better-auth|@better-auth|better-call|@better-fetch|@supabase|jose|zod)[\\/]/ },
              { name: 'vendor-motion', test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/ },
            ],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify: file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
