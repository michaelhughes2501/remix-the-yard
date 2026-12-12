// In the Android app the site runs from https://localhost, so calls to /api/...
// must go to the live server instead. VITE_API_URL (set in .env.android) names
// it; on the website it is empty and nothing changes.
export const API_BASE = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

/** The full address for an /api/... path (unchanged on the website). */
export function apiUrl(path: string): string {
  return API_BASE && path.startsWith('/api/') ? `${API_BASE}${path}` : path;
}

// The app calls fetch('/api/...') in many places; send those to API_BASE.
// Sign-in uses bearer tokens, not cookies, so no credentials go cross-site.
if (API_BASE && typeof window !== 'undefined') {
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    original(typeof input === 'string' ? apiUrl(input) : input, init);
}
