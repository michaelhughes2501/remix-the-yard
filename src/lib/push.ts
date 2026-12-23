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
  addListener(
    event: "pushNotificationActionPerformed",
    listener: (action: { notification?: { data?: Record<string, string> } }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

// Guarded: importing this module in Node tests must not throw when there
// is no native bridge/window. On device this registers normally.
const PushNotifications: PushNotificationsPlugin = (() => {
  try {
    return registerPlugin<PushNotificationsPlugin>("PushNotifications");
  } catch {
    return {} as PushNotificationsPlugin;
  }
})();

let startedForToken: string | null = null;
let deviceToken: string | null = null;
let listenerHandles: Array<{ remove: () => Promise<void> }> = [];

/**
 * Ask permission, register with FCM, and save the device token for the
 * signed-in member. Safe to call on every sign-in; no-ops when disabled,
 * on web, or when the plugin is not in the build.
 */
export async function registerPushNotifications(authToken: string): Promise<boolean> {
  if (!authToken) return false;
  if (!pushEnabledFromEnv(((import.meta as any).env ?? {}) as Record<string, unknown>)) return false;
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("PushNotifications")) return false;
  if (startedForToken === authToken) return true;
  try {
    const permission = await PushNotifications.requestPermissions();
    if (permission.receive !== "granted") return false;
    listenerHandles.push(await PushNotifications.addListener("registration", (token) => {
      deviceToken = token.value;
      void fetch("/api/push/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ token: token.value, platform: Capacitor.getPlatform() }),
      }).catch(() => undefined);
    }));
    listenerHandles.push(await PushNotifications.addListener("registrationError", () => undefined));
    listenerHandles.push(await PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
      const link = action.notification?.data?.link;
      if (link) window.dispatchEvent(new CustomEvent("changeTab", { detail: link }));
    }));
    await PushNotifications.register();
    startedForToken = authToken;
    return true;
  } catch {
    return false;
  }
}

/**
 * Logout cleanup: remove this device's token from the former member and
 * drop native listeners, so pushes never reach a shared device after an
 * account change. Best-effort; never blocks logout.
 */
export async function unregisterPushNotifications(authToken: string): Promise<void> {
  const handles = listenerHandles;
  listenerHandles = [];
  startedForToken = null;
  const tokenToRemove = deviceToken;
  deviceToken = null;
  for (const handle of handles) {
    try { await handle.remove(); } catch { /* already removed */ }
  }
  if (!authToken || !tokenToRemove) return;
  try {
    await fetch("/api/push/tokens", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ token: tokenToRemove }),
    });
  } catch { /* best-effort */ }
}
