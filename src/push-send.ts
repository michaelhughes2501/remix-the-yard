// Server-side FCM sending for The Yard (Dec 22, 2026). OFF by default.
//
// Sends only when FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY are
// set on the server (from the clean oakwood-feloniousapps Firebase project's
// service account; server env only, never VITE_*, never committed). With any
// of them empty this is a no-op and in-app notifications still deliver.
//
// Payloads never contain kite/message content, names of anonymous senders,
// or anything sensitive: just a generic title/body and the tab to open.
import crypto from "node:crypto";

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export function fcmConfigFromEnv(env: Record<string, string | undefined>): FcmConfig | null {
  const projectId = (env.FCM_PROJECT_ID || "").trim();
  const clientEmail = (env.FCM_CLIENT_EMAIL || "").trim();
  // Hosts often store the PEM with literal \n escapes.
  const privateKey = (env.FCM_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim();
  if (!projectId || !clientEmail || !privateKey.includes("BEGIN PRIVATE KEY")) return null;
  return { projectId, clientEmail, privateKey };
}

export interface PushNotice {
  title: string;
  body: string;
  link: string;
}

/** Generic kite notice: no content, no sender name (anonymous-safe). */
export function kitePushNotice(): PushNotice {
  return { title: "The Yard", body: "You have a new kite.", link: "kites" };
}

export function buildFcmMessage(token: string, notice: PushNotice): Record<string, unknown> {
  return {
    message: {
      token,
      notification: { title: notice.title, body: notice.body },
      data: { link: notice.link },
      android: { priority: "HIGH" },
    },
  };
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

let cachedAccessToken: { value: string; expiresAt: number } | null = null;

async function accessToken(config: FcmConfig): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.value;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: config.clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const assertion = `${header}.${claims}.${base64url(signer.sign(config.privateKey))}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) throw new Error(`FCM auth failed (${res.status})`);
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error("FCM auth returned no access token");
  cachedAccessToken = {
    value: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
  return data.access_token;
}

/**
 * Send a notice to device tokens. Returns tokens FCM says are dead
 * (UNREGISTERED / invalid) so the caller can delete them. Never throws:
 * push is best-effort and must not fail the action that triggered it.
 */
export async function sendPushToTokens(
  config: FcmConfig | null,
  tokens: string[],
  notice: PushNotice,
): Promise<string[]> {
  if (!config || tokens.length === 0) return [];
  const dead: string[] = [];
  try {
    const token = await accessToken(config);
    for (const deviceToken of tokens) {
      try {
        const res = await fetch(
          `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(buildFcmMessage(deviceToken, notice)),
          },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          if ((res.status === 404 || res.status === 400) && /UNREGISTERED|INVALID_ARGUMENT|not a valid FCM/i.test(text)) {
            dead.push(deviceToken);
          } else {
            // Diagnosable, not silent: bad service account, quota, outage.
            console.error(`[push] FCM send failed (${res.status}):`, text.slice(0, 200));
          }
        }
      } catch {
        /* one bad token must not stop the rest */
      }
    }
  } catch (err) {
    console.error("[push] FCM send failed:", (err as Error)?.message || err);
  }
  return dead;
}
