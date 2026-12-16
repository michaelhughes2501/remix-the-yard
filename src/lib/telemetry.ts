// Env-gated telemetry scaffolding (Dec 15, 2026 Play pass).
// OFF by default: nothing loads and nothing is collected unless
// VITE_GA_MEASUREMENT_ID is set at build time (web GA4 tag).
// Native Android crash/usage reporting is separate: Firebase Crashlytics +
// Firebase Analytics are wired in android/app/build.gradle and only activate
// when google-services.json is present (owner Firebase console step, see
// OBSERVABILITY.md). Never send crisis, health, legal-case, message, or
// other sensitive content as analytics events; pageviews only.
declare global {
  interface Window { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void }
}
export function initTelemetry(): void {
  const id = import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined;
  if (!id || typeof document === "undefined") return;
  if (document.querySelector(`script[data-ga="${id}"]`)) return;
  const s = document.createElement("script");
  s.async = true;
  s.dataset.ga = id;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  window.gtag = (...args: unknown[]) => { window.dataLayer!.push(args); };
  window.gtag("js", new Date());
  window.gtag("config", id, { anonymize_ip: true });
}
