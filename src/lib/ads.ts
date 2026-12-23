// AdMob scaffolding for The Yard (Dec 22, 2026). OFF by default.
//
// Nothing here loads an ad unless ALL of these are true at build/runtime:
//   1. VITE_ADMOB_APP_ID and the format's VITE_ADMOB_*_ID are set to real IDs
//      from Michael's own AdMob account (empty = disabled; no IDs are invented
//      or shipped in this repo, and Google test IDs are never hardcoded).
//   2. The native AdMob plugin is installed in the Android build
//      (@capacitor-community/admob, version matched to Capacitor 9 — owner
//      step, see OBSERVABILITY.md) and the AdMob app ID meta-data is in
//      AndroidManifest.xml. Without the plugin every call is a no-op.
//   3. Google UMP consent allows requesting ads (canRequestAds). If consent
//      info cannot be obtained, we fail closed and show no ads.
//
// Placement policy: ads may only appear on the allowlisted tabs below.
// Crisis, support, safety, messaging (kites), health, legal, parole, vault,
// profile/admin and help surfaces are ad-free, always. Rewarded ads are
// opt-in only and are never auto-triggered; there is no reward economy yet,
// so nothing calls them until Michael defines what a reward unlocks (and it
// must never gate crisis help, safety/report/block, or account deletion).
import { Capacitor, registerPlugin } from "@capacitor/core";

export type AdFormat =
  | "banner"
  | "interstitial"
  | "rewarded"
  | "rewardedInterstitial"
  | "appOpen"
  | "native";

export interface AdConfig {
  appId: string;
  units: Record<AdFormat, string>;
}

const APP_ID_RE = /^ca-app-pub-\d{16}~\d{10}$/;
const UNIT_ID_RE = /^ca-app-pub-\d{16}\/\d{10}$/;

function clean(value: unknown, re: RegExp): string {
  return typeof value === "string" && re.test(value.trim()) ? value.trim() : "";
}

/** Parse AdMob IDs from env. Empty or malformed values disable that format. */
export function parseAdConfig(env: Record<string, unknown>): AdConfig {
  return {
    appId: clean(env.VITE_ADMOB_APP_ID, APP_ID_RE),
    units: {
      banner: clean(env.VITE_ADMOB_BANNER_ID, UNIT_ID_RE),
      interstitial: clean(env.VITE_ADMOB_INTERSTITIAL_ID, UNIT_ID_RE),
      rewarded: clean(env.VITE_ADMOB_REWARDED_ID, UNIT_ID_RE),
      rewardedInterstitial: clean(env.VITE_ADMOB_REWARDED_INTERSTITIAL_ID, UNIT_ID_RE),
      appOpen: clean(env.VITE_ADMOB_APP_OPEN_ID, UNIT_ID_RE),
      native: clean(env.VITE_ADMOB_NATIVE_ID, UNIT_ID_RE),
    },
  };
}

export function adConfigFromEnv(): AdConfig {
  return parseAdConfig(((import.meta as any).env ?? {}) as Record<string, unknown>);
}

export function isFormatConfigured(config: AdConfig, format: AdFormat): boolean {
  return Boolean(config.appId && config.units[format]);
}

/**
 * The only tabs where an ad may ever show. Everything else — mental-health,
 * help, safe-walk, kites (messaging), ai-guide, checkin, parole, cases,
 * vault, resources, mentorship, yard, tools, profile, admin — is ad-free.
 */
export const AD_ALLOWED_TABS = ["opportunities", "forum", "achievements", "calendar"] as const;

export function isAdAllowedOnTab(tab: string): boolean {
  return (AD_ALLOWED_TABS as readonly string[]).includes(tab);
}

export interface ConsentInfo {
  status?: string;
  isConsentFormAvailable?: boolean;
  canRequestAds?: boolean;
}

/** Ads may be requested only when UMP explicitly says so. Fail closed. */
export function canRequestAdsAfterConsent(info: ConsentInfo | null | undefined): boolean {
  return info?.canRequestAds === true;
}

/** Interstitial frequency cap: at most one per interval, never back-to-back. */
export const INTERSTITIAL_MIN_INTERVAL_MS = 3 * 60 * 1000;
let lastInterstitialAt = 0;
export function interstitialCapAllows(now: number, lastShownAt: number): boolean {
  return lastShownAt === 0 || now - lastShownAt >= INTERSTITIAL_MIN_INTERVAL_MS;
}

// Native bridge to @capacitor-community/admob (plugin name "AdMob"). Typed
// locally so the web build needs no new dependency; methods that a given
// plugin version does not provide are treated as unsupported, never faked.
// Native ads are not supported by that plugin, so `native` stays reserved
// config until a native-ads plugin/custom Android view is added by the owner.
interface AdMobPlugin {
  initialize(): Promise<void>;
  requestConsentInfo(): Promise<ConsentInfo>;
  showConsentForm(): Promise<ConsentInfo>;
  showPrivacyOptionsForm?(): Promise<void>;
  showBanner(options: Record<string, unknown>): Promise<void>;
  hideBanner(): Promise<void>;
  removeBanner?(): Promise<void>;
  prepareInterstitial(options: Record<string, unknown>): Promise<void>;
  showInterstitial(): Promise<void>;
  prepareRewardVideoAd(options: Record<string, unknown>): Promise<void>;
  showRewardVideoAd(): Promise<unknown>;
  prepareRewardInterstitialAd?(options: Record<string, unknown>): Promise<void>;
  showRewardInterstitialAd?(): Promise<unknown>;
  loadAppOpen?(options: Record<string, unknown>): Promise<void>;
  showAppOpen?(): Promise<void>;
  prepareAppOpenAd?(options: Record<string, unknown>): Promise<void>;
  showAppOpenAd?(): Promise<void>;
}

// Guarded: importing this module in Node tests must not throw when there
// is no native bridge/window. On device this registers normally.
const AdMob: AdMobPlugin = (() => {
  try {
    return registerPlugin<AdMobPlugin>("AdMob");
  } catch {
    return {} as AdMobPlugin;
  }
})();

export type AdResult =
  | { shown: true }
  | { shown: false; reason: "disabled" | "ad_free_tab" | "no_consent" | "unsupported" | "capped" | "error" };

let initialized = false;
let consentAllowsAds = false;

/**
 * UMP consent first, then SDK init, only when ads may be requested.
 * Safe to call repeatedly; no-ops when disabled or plugin is absent.
 */
export async function initializeAds(config: AdConfig = adConfigFromEnv()): Promise<boolean> {
  if (!config.appId || !Object.values(config.units).some(Boolean)) return false;
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("AdMob")) return false;
  if (initialized) return consentAllowsAds;
  try {
    let info = await AdMob.requestConsentInfo();
    if (info?.isConsentFormAvailable && info?.status === "REQUIRED") {
      info = await AdMob.showConsentForm();
    }
    consentAllowsAds = canRequestAdsAfterConsent(info);
    if (!consentAllowsAds) return false;
    await AdMob.initialize();
    initialized = true;
    return true;
  } catch {
    consentAllowsAds = false;
    return false;
  }
}

/** Let members revisit ad privacy choices (UMP privacy options form). */
export async function showAdPrivacyOptions(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("AdMob")) return false;
  try {
    if (typeof AdMob.showPrivacyOptionsForm !== "function") return false;
    await AdMob.showPrivacyOptionsForm();
    // Consent may have been withdrawn: drop the cached result so the next
    // ad request re-checks UMP instead of reusing a stale "true".
    initialized = false;
    consentAllowsAds = false;
    return true;
  } catch {
    return false;
  }
}

async function ready(config: AdConfig, format: AdFormat, tab?: string): Promise<AdResult | null> {
  if (!isFormatConfigured(config, format)) return { shown: false, reason: "disabled" };
  if (tab !== undefined && !isAdAllowedOnTab(tab)) return { shown: false, reason: "ad_free_tab" };
  if (!(await initializeAds(config))) return { shown: false, reason: "no_consent" };
  return null;
}

export async function showBannerAd(tab: string, config: AdConfig = adConfigFromEnv()): Promise<AdResult> {
  const blocked = await ready(config, "banner", tab);
  if (blocked) return blocked;
  try {
    await AdMob.showBanner({
      adId: config.units.banner,
      adSize: "ADAPTIVE_BANNER",
      position: "BOTTOM_CENTER",
      margin: 80,
    });
    return { shown: true };
  } catch {
    return { shown: false, reason: "error" };
  }
}

export async function hideBannerAd(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("AdMob")) return;
  try {
    await AdMob.hideBanner();
  } catch {
    /* banner was not showing */
  }
}

/** Call only at a natural break on an allowlisted tab; capped, never on crisis/support flows. */
export async function showInterstitialAd(tab: string, config: AdConfig = adConfigFromEnv()): Promise<AdResult> {
  const blocked = await ready(config, "interstitial", tab);
  if (blocked) return blocked;
  if (!interstitialCapAllows(Date.now(), lastInterstitialAt)) return { shown: false, reason: "capped" };
  // Reserve the interval before awaiting native work so concurrent callers
  // cannot both pass the cap and show back-to-back ads.
  const previousInterstitialAt = lastInterstitialAt;
  lastInterstitialAt = Date.now();
  try {
    await AdMob.prepareInterstitial({ adId: config.units.interstitial });
    await AdMob.showInterstitial();
    return { shown: true };
  } catch {
    lastInterstitialAt = previousInterstitialAt;
    return { shown: false, reason: "error" };
  }
}

/** Opt-in only: call from an explicit member tap, never automatically. */
export async function showRewardedAd(
  format: "rewarded" | "rewardedInterstitial",
  tab: string,
  config: AdConfig = adConfigFromEnv(),
): Promise<AdResult> {
  const blocked = await ready(config, format, tab);
  if (blocked) return blocked;
  try {
    if (format === "rewarded") {
      await AdMob.prepareRewardVideoAd({ adId: config.units.rewarded });
      await AdMob.showRewardVideoAd();
    } else {
      if (typeof AdMob.prepareRewardInterstitialAd !== "function" || typeof AdMob.showRewardInterstitialAd !== "function") {
        return { shown: false, reason: "unsupported" };
      }
      await AdMob.prepareRewardInterstitialAd({ adId: config.units.rewardedInterstitial });
      await AdMob.showRewardInterstitialAd();
    }
    return { shown: true };
  } catch {
    return { shown: false, reason: "error" };
  }
}

export async function showAppOpenAd(tab: string, config: AdConfig = adConfigFromEnv()): Promise<AdResult> {
  const blocked = await ready(config, "appOpen", tab);
  if (blocked) return blocked;
  try {
    // @capacitor-community/admob exposes loadAppOpen/showAppOpen; older
    // bridges used prepareAppOpenAd/showAppOpenAd. Support both, fake none.
    const load = AdMob.loadAppOpen ?? AdMob.prepareAppOpenAd;
    const show = AdMob.showAppOpen ?? AdMob.showAppOpenAd;
    if (typeof load !== "function" || typeof show !== "function") {
      return { shown: false, reason: "unsupported" };
    }
    await load.call(AdMob, { adId: config.units.appOpen });
    await show.call(AdMob);
    return { shown: true };
  } catch {
    return { shown: false, reason: "error" };
  }
}

/**
 * Native ads: config is reserved (VITE_ADMOB_NATIVE_ID) but the community
 * AdMob plugin has no native format. Returns unsupported instead of faking
 * an ad view; rendering needs a native-ads plugin or custom Android code.
 */
export async function showNativeAd(config: AdConfig = adConfigFromEnv()): Promise<AdResult> {
  if (!isFormatConfigured(config, "native")) return { shown: false, reason: "disabled" };
  return { shown: false, reason: "unsupported" };
}
