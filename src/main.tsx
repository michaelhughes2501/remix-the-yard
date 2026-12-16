import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import './lib/api-base';
import App from './App.tsx';
import { legalPageFor } from './components/LegalPages.tsx';
import './index.css';
import { initTelemetry } from './lib/telemetry';

// Env-gated GA4 (off unless VITE_GA_MEASUREMENT_ID is set; see OBSERVABILITY.md).
initTelemetry();

// The privacy, terms, child safety and account deletion pages open without signing in.
const legalPage = legalPageFor(window.location.pathname);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {legalPage ?? <App />}
  </StrictMode>,
);

// Installable app: the service worker caches the app shell (never API data).
// Registered from here, not an inline script, so the strict CSP stays as it is.
if (import.meta.env.PROD && !import.meta.env.VITE_API_URL && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.error('Service worker registration failed:', err));
  });
}
