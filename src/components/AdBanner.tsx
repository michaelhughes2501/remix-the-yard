import { useEffect } from 'react';
import { hideBannerAd, isAdAllowedOnTab, showBannerAd } from '../lib/ads';

/**
 * Native AdMob banner slot. Renders nothing itself (the banner is a native
 * overlay) and only ever shows on allowlisted tabs; on every crisis,
 * support, safety or messaging tab it hides the banner. With no AdMob IDs
 * configured (the default) this is a complete no-op.
 */
export default function AdBanner({ activeTab }: { activeTab: string }) {
  useEffect(() => {
    let cancelled = false;
    if (isAdAllowedOnTab(activeTab)) {
      void showBannerAd(activeTab).then(() => {
        // Tab changed while the native show was pending: never leave a
        // stale banner sitting on an ad-free tab.
        if (cancelled) void hideBannerAd();
      });
    } else {
      void hideBannerAd();
    }
    return () => {
      cancelled = true;
      void hideBannerAd();
    };
  }, [activeTab]);
  return null;
}
