// Vercel health check for The Yard web deployment.
//
// The real API (Express + Neon) runs on Render; vercel.json proxies every
// other /api/* path there. This function only reports whether the Vercel
// deployment itself is configured: it checks env var NAMES for presence
// (plain name or Vercel's REMIXYARD_-prefixed Neon integration name) and
// never reads or returns their values. It does not fake a database query —
// "ok" means the names are configured, and the proxied API on Render is
// the source of truth for database readiness.
type Env = Record<string, string | undefined>;

export function healthReport(env: Env = process.env) {
  const present = (...names: string[]) => names.some((name) => Boolean(env[name]?.trim()));
  const configured = {
    database: present("DATABASE_URL", "REMIXYARD_DATABASE_URL"),
    neonAuth: present("NEON_AUTH_BASE_URL", "REMIXYARD_NEON_AUTH_BASE_URL"),
    neonAuthClient: present("VITE_NEON_AUTH_URL", "REMIXYARD_VITE_NEON_AUTH_URL"),
  };
  const missing = Object.entries(configured)
    .filter(([, ok]) => !ok)
    .map(([key]) => key);
  return {
    status: missing.length === 0 ? "ok" : "degraded",
    service: "the-yard-web",
    configured,
    ...(missing.length ? { missing } : {}),
  };
}

export default function handler(
  _request: { method?: string },
  response: {
    statusCode: number;
    setHeader: (name: string, value: string) => void;
    end: (body: string) => void;
  },
): void {
  const report = healthReport();
  response.statusCode = report.status === "ok" ? 200 : 503;
  response.setHeader("content-type", "application/json");
  response.setHeader("cache-control", "no-store");
  response.end(JSON.stringify(report));
}
