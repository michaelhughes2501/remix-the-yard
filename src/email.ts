// Outbound email for the legacy username/password sign-in (local runs and any
// deployment without Neon Auth). Production sign-in goes through Neon Auth,
// which sends its own reset mail; this covers the fallback routes in server.ts.
//
// Provider: Resend's HTTP API, called with fetch so no SDK dependency is added.
// Set in the server environment (Render > Environment):
//   RESEND_API_KEY  - Resend API key (secret, server only)
//   EMAIL_FROM      - verified sender, e.g. "The Yard <no-reply@yourdomain.org>"
//   APP_URL         - public site URL used for the reset link
// Without RESEND_API_KEY/EMAIL_FROM nothing is sent and the caller falls back
// to its previous behaviour (dev-only token log; generic response either way).

export interface EmailConfig {
  apiKey: string;
  from: string;
  appUrl: string;
}

export function emailConfig(env: Record<string, string | undefined>): EmailConfig | null {
  const apiKey = (env.RESEND_API_KEY || "").trim();
  const from = (env.EMAIL_FROM || "").trim();
  if (!apiKey || !from) return null;
  const appUrl = (env.APP_URL || "").trim().replace(/\/$/, "");
  return { apiKey, from, appUrl };
}

export function passwordResetEmail(config: EmailConfig, token: string) {
  const link = config.appUrl ? `${config.appUrl}/?token=${encodeURIComponent(token)}` : "";
  const lines = [
    "Someone asked to reset the password for your The Yard account.",
    "",
    ...(link ? [`Reset it here (link works for 1 hour): ${link}`, ""] : []),
    `Or enter this code in the app: ${token}`,
    "",
    "If this wasn't you, ignore this email — your password stays the same.",
  ];
  return {
    subject: "Reset your The Yard password",
    text: lines.join("\n"),
  };
}

type FetchLike = (url: string, init: any) => Promise<{ ok: boolean; status: number }>;

// Returns true when the provider accepted the message. Never throws and never
// logs the token or the API key.
export async function sendPasswordResetEmail(
  config: EmailConfig,
  to: string,
  token: string,
  fetchImpl: FetchLike = fetch as any,
): Promise<boolean> {
  const { subject, text } = passwordResetEmail(config, token);
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: config.from, to: [to], subject, text }),
    });
    if (!res.ok) console.error(`[email] Resend refused password-reset mail (HTTP ${res.status})`);
    return res.ok;
  } catch (err) {
    console.error("[email] password-reset mail failed:", (err as Error)?.message || err);
    return false;
  }
}
