'use client';

import { useEffect } from 'react';
import { apiRequest } from '@/lib/api';

interface PublicMarketingConfig {
  pixels: {
    metaPixelId?: string;
    tiktokPixelId?: string;
    ga4MeasurementId?: string;
    consentRequired?: boolean;
  };
}

/**
 * Runtime loader for sanitized public tracking pixels (Meta Pixel, TikTok Pixel, GA4).
 * Strictly fetches ONLY public IDs from `/api/v1/marketing/public-config`; zero server secrets exist in frontend.
 */
export function TrackingPixels() {
  useEffect(() => {
    let cancelled = false;
    apiRequest<PublicMarketingConfig>('/marketing/public-config')
      .then((res) => {
        if (cancelled) return;
        const { ga4MeasurementId, metaPixelId, tiktokPixelId } = res.data.pixels || {};

        if (ga4MeasurementId && /^G-[A-Z0-9]+$/i.test(ga4MeasurementId)) {
          if (!document.getElementById('qf-ga4-script')) {
            const s = document.createElement('script');
            s.id = 'qf-ga4-script';
            s.async = true;
            s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4MeasurementId)}`;
            document.head.appendChild(s);
          }
        }

        if (metaPixelId && /^\d{6,20}$/.test(metaPixelId)) {
          document.documentElement.dataset.metaPixelId = metaPixelId;
        }
        if (tiktokPixelId && /^[A-Z0-9]{6,32}$/i.test(tiktokPixelId)) {
          document.documentElement.dataset.tiktokPixelId = tiktokPixelId;
        }
      })
      .catch(() => {
        // Non-blocking telemetry config
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return null;
}
