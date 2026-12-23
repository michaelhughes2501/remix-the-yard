// FCM push registration for The Yard (Dec 22, 2026). OFF by default.
//
// Enabled only when VITE_PUSH_ENABLED=true at build time AND the native
// @capacitor/push-notifications plugin is installed in the Android build
// (owner step, see OBSERVABILITY.md) with the clean Firebase project's
// google-services.json in android/app/. Without either, this is a no-op and
// in-app notifications (the notifications table) keep working as before.
//
// The device token is registered against the signed-in member only
// (POST /api/push/tokens with their auth token). Push payloads sent by the
// server never contain message content — see src/push-send.ts.
import { Capacitor, registerPlugin } from "@capacitor/core";

export function pushEnabledFromEnv(env: Record<string, unknown>): boolean {
  return env.VITE_PUSH_ENABLED === "true";
}

interface PushNotificationsPlugin {
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  addListener(
    event: "registration",
    listener: (token: { value: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    event: "registrationError",
    listener: (error: unknown) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const PushNotifications = registerPlugin<PushNotificationsPlugin>("PushNotifications");

let startedForToken: string | null = null;

/**
 * Ask permission, register with FCM, and save the device token for the
 * signed-in member. Safe to call on every sign-in; no-ops when disabled,
 * on web, or when the plugin is not in the build.
 */
export async function registerPushNotifications(authToken: string): Promise<boolean> {
  if (!authToken) return false;
  if (!pushEnabledFromEnv((import.meta as any).env ?? {}) as Record<string, unknown>) return false;
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("PushNotifications")) return false;
  if (startedForToken === authToken) return true;
  try {
    const permission = await PushNotifications.requestPermissions();
    if (permission.receive !== "granted") return false;
    await PushNotifications.addListener("registration", (token) => {
      void fetch("/api/push/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ token: token.value, platform: Capacitor.getPlatform() }),
      }).catch(() => undefined);
    });
    await PushNotifications.addListener("registrationError", () => undefined);
    await PushNotifications.register();
    startedForToken = authToken;
    return true;
  } catch {
    return false;
  }
}
