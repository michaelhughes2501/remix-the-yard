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
    if (isAdAllowedOnTab(activeTab)) {
      void showBannerAd(activeTab);
    } else {
      void hideBannerAd();
    }
    return () => {
      void hideBannerAd();
    };
  }, [activeTab]);
  return null;
}
