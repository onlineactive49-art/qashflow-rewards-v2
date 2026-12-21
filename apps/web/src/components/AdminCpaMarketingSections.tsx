'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, Megaphone, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import type { LanguageCode } from '@qashflow/shared';
import { apiRequest } from '@/lib/api';

export type AdminPhase3Tab = 'cpa_networks' | 'cpa_offers' | 'cpa_conversions' | 'advertising' | 'pixels_seo';

interface CpaNetworkRow {
  id: string;
  slug: string;
  name: string;
  integrationType: string;
  disabledCountries: string[];
  defaultUserSharePct: number;
  incentivePolicyVerified: boolean;
  isActive: boolean;
  postbackEndpoint: string;
}

interface CpaOfferRow {
  id: string;
  networkName: string;
  externalOfferId: string;
  titleAr: string;
  titleEn: string;
  grossPayoutMinor: number;
  userRewardMinor: number;
  platformMarginMinor: number;
  allowedCountries: string[];
  disabledCountries: string[];
  holdDays: number;
  isActive: boolean;
}

interface CpaConversionRow {
  id: string;
  externalConversionId: string;
  userEmail: string;
  networkName: string;
  offerTitleAr: string;
  countryCode: string;
  grossPayoutMinor: number;
  userRewardMinor: number;
  platformMarginMinor: number;
  status: string;
}

interface AdPlacementRow {
  id: string;
  name: string;
  provider: string;
  scriptOrBannerUrl: string | null;
  config: { slot?: string; platform?: string; unitOrZoneId?: string; allowedCountries?: string[] };
  cashRewardCoupled: boolean;
  isEnabled: boolean;
}

export function AdminCpaMarketingSections(props: {
  section: AdminPhase3Tab;
  lang: LanguageCode;
  notify: (ok: boolean, msg: string) => void;
  onMutated: () => void;
}) {
  const { section, lang, notify, onMutated } = props;

  const [networks, setNetworks] = useState<CpaNetworkRow[]>([]);
  const [offers, setOffers] = useState<CpaOfferRow[]>([]);
  const [conversions, setConversions] = useState<CpaConversionRow[]>([]);
  const [ads, setAds] = useState<AdPlacementRow[]>([]);

  // Network Form
  const [netSlug, setNetSlug] = useState('');
  const [netName, setNetName] = useState('');
  const [netApiKey, setNetApiKey] = useState('');
  const [netSecret, setNetSecret] = useState('');
  const [netVerified, setNetVerified] = useState(false);

  // Offer Form
  const [offNetId, setOffNetId] = useState('');
  const [offExtId, setOffExtId] = useState('');
  const [offTitleAr, setOffTitleAr] = useState('');
  const [offTitleEn, setOffTitleEn] = useState('');
  const [offGross, setOffGross] = useState('400');
  const [offReward, setOffReward] = useState('200');
  const [offUrl, setOffUrl] = useState('https://partner.example/track?click_id={click_id}&offer={offer_id}');

  // Ad Placement Form
  const [adName, setAdName] = useState('');
  const [adProvider, setAdProvider] = useState<'admob' | 'adsterra' | 'custom_display' | 'direct_sponsor'>('adsterra');
  const [adSlot, setAdSlot] = useState<'home_banner' | 'catalog_inline' | 'footer_native' | 'mobile_banner'>('home_banner');
  const [adZoneId, setAdZoneId] = useState('');

  // Pixels & SEO Form
  const [metaPixelId, setMetaPixelId] = useState('');
  const [metaEnabled, setMetaEnabled] = useState(false);
  const [metaCapiToken, setMetaCapiToken] = useState('');
  const [tiktokPixelId, setTiktokPixelId] = useState('');
  const [tiktokEnabled, setTiktokEnabled] = useState(false);
  const [ga4Id, setGa4Id] = useState('');
  const [ga4Enabled, setGa4Enabled] = useState(false);
  const [seoTitleAr, setSeoTitleAr] = useState('');
  const [seoDescAr, setSeoDescAr] = useState('');

  const load = useCallback(async () => {
    try {
      if (section === 'cpa_networks' || section === 'cpa_offers') {
        const netRes = await apiRequest<CpaNetworkRow[]>('/admin/cpa/networks', { tokenKey: 'qf_v2_admin' });
        setNetworks(netRes.data);
        if (!offNetId && netRes.data[0]) setOffNetId(netRes.data[0].id);
      }
      if (section === 'cpa_offers') {
        const res = await apiRequest<CpaOfferRow[]>('/admin/cpa/offers', { tokenKey: 'qf_v2_admin' });
        setOffers(res.data);
      }
      if (section === 'cpa_conversions') {
        const res = await apiRequest<CpaConversionRow[]>('/admin/cpa/conversions', { tokenKey: 'qf_v2_admin' });
        setConversions(res.data);
      }
      if (section === 'advertising') {
        const res = await apiRequest<AdPlacementRow[]>('/admin/ads/placements', { tokenKey: 'qf_v2_admin' });
        setAds(res.data);
      }
      if (section === 'pixels_seo') {
        const [px, seo] = await Promise.all([
          apiRequest<{
            metaPixelId: string;
            metaEnabled: boolean;
            tiktokPixelId: string;
            tiktokEnabled: boolean;
            ga4MeasurementId: string;
            ga4Enabled: boolean;
          }>('/admin/marketing/pixels', { tokenKey: 'qf_v2_admin' }),
          apiRequest<{ siteTitleAr: string; metaDescriptionAr: string }>('/admin/marketing/seo', {
            tokenKey: 'qf_v2_admin',
          }),
        ]);
        setMetaPixelId(px.data.metaPixelId);
        setMetaEnabled(px.data.metaEnabled);
        setTiktokPixelId(px.data.tiktokPixelId);
        setTiktokEnabled(px.data.tiktokEnabled);
        setGa4Id(px.data.ga4MeasurementId);
        setGa4Enabled(px.data.ga4Enabled);
        setSeoTitleAr(seo.data.siteTitleAr);
        setSeoDescAr(seo.data.metaDescriptionAr);
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load Phase 3 admin module');
    }
  }, [section, notify, offNetId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (section === 'cpa_networks') {
    return (
      <div className="space-y-5">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/admin/cpa/networks', {
                method: 'POST',
                tokenKey: 'qf_v2_admin',
                body: {
                  slug: netSlug,
                  name: netName,
                  integrationType: 'postback_only',
                  apiKey: netApiKey,
                  postbackSecret: netSecret,
                  incentivePolicyVerified: netVerified,
                  isActive: netVerified,
                },
              });
              setNetSlug('');
              setNetName('');
              setNetApiKey('');
              setNetSecret('');
              await load();
              onMutated();
              notify(true, lang === 'ar' ? 'تمت إضافة شبكة CPA وتشفير المفاتيح' : 'CPA network saved');
            } catch (err) {
              notify(false, err instanceof Error ? err.message : 'Failed');
            }
          }}
          className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3"
        >
          <div className="grid sm:grid-cols-4 gap-3">
            <input
              type="text"
              required
              dir="ltr"
              placeholder="slug (e.g. cpalead)"
              value={netSlug}
              onChange={(e) => setNetSlug(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
            />
            <input
              type="text"
              required
              placeholder={lang === 'ar' ? 'اسم الشبكة' : 'Network Name'}
              value={netName}
              onChange={(e) => setNetName(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <input
              type="password"
              required
              dir="ltr"
              placeholder="API Key (encrypted)"
              value={netApiKey}
              onChange={(e) => setNetApiKey(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <input
              type="password"
              required
              minLength={8}
              dir="ltr"
              placeholder="HMAC Postback Secret"
              value={netSecret}
              onChange={(e) => setNetSecret(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-[#0F2854]">
              <input type="checkbox" checked={netVerified} onChange={(e) => setNetVerified(e.target.checked)} />
              <span>
                {lang === 'ar'
                  ? 'أؤكد مراجعة شروط الحوافز (Incentive Policy Verified) لهذه الشبكة'
                  : 'Incentive policy compliance verified'}
              </span>
            </label>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F2854] text-white text-xs font-bold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'إضافة الشبكة' : 'Add CPA Network'}</span>
            </button>
          </div>
        </form>

        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">{lang === 'ar' ? 'الشبكة' : 'Network'}</th>
                <th className="p-3 text-start">Postback URL</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الامتثال' : 'Policy'}</th>
                <th className="p-3 text-end">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {networks.map((n) => (
                <tr key={n.id}>
                  <td className="p-3">
                    <div className="font-bold text-[#0F2854]">{n.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">{n.slug}</div>
                  </td>
                  <td className="p-3 font-mono text-[#1C4D8D]" dir="ltr">
                    {n.postbackEndpoint}
                  </td>
                  <td className="p-3">
                    <span className={`px-2 py-0.5 rounded-full font-bold ${n.incentivePolicyVerified ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                      {n.incentivePolicyVerified ? 'Verified' : 'Unverified'}
                    </span>
                  </td>
                  <td className="p-3 text-end">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiRequest(`/admin/cpa/networks/${n.id}`, {
                            method: 'PATCH',
                            tokenKey: 'qf_v2_admin',
                            body: { isActive: !n.isActive },
                          });
                          await load();
                        } catch (err) {
                          notify(false, err instanceof Error ? err.message : 'Toggle failed');
                        }
                      }}
                      className="px-3 py-1 rounded-lg border border-slate-200 font-bold"
                    >
                      {n.isActive ? 'تعطيل' : 'تفعيل'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === 'cpa_offers') {
    return (
      <div className="space-y-5">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/admin/cpa/offers', {
                method: 'POST',
                tokenKey: 'qf_v2_admin',
                body: {
                  networkId: offNetId,
                  externalOfferId: offExtId,
                  titleAr: offTitleAr,
                  titleEn: offTitleEn,
                  titleFr: offTitleEn,
                  instructionsAr: offTitleAr,
                  instructionsEn: offTitleEn,
                  instructionsFr: offTitleEn,
                  category: 'app_install',
                  platform: 'android',
                  grossPayoutMinor: Number(offGross),
                  userRewardMinor: Number(offReward),
                  allowedCountries: ['TN', 'SA', 'AE', 'EG', 'MA', 'DZ', 'QA', 'KW'],
                  trackingUrlTemplate: offUrl,
                  holdDays: 7,
                },
              });
              setOffExtId('');
              setOffTitleAr('');
              setOffTitleEn('');
              await load();
              notify(true, 'CPA offer added');
            } catch (err) {
              notify(false, err instanceof Error ? err.message : 'Offer creation failed');
            }
          }}
          className="rounded-2xl bg-white border border-slate-200 p-5 grid sm:grid-cols-4 gap-3"
        >
          <select
            value={offNetId}
            onChange={(e) => setOffNetId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          >
            {networks.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            required
            dir="ltr"
            placeholder="External Offer ID"
            value={offExtId}
            onChange={(e) => setOffExtId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="text"
            required
            placeholder="عنوان العرض بالعربية"
            value={offTitleAr}
            onChange={(e) => setOffTitleAr(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="English Title"
            value={offTitleEn}
            onChange={(e) => setOffTitleEn(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="number"
            required
            placeholder="Gross Payout ¢"
            value={offGross}
            onChange={(e) => setOffGross(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="number"
            required
            placeholder="User Reward ¢"
            value={offReward}
            onChange={(e) => setOffReward(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="url"
            required
            dir="ltr"
            value={offUrl}
            onChange={(e) => setOffUrl(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <button type="submit" className="rounded-xl bg-[#0F2854] text-white text-xs font-bold py-2">
            {lang === 'ar' ? 'إضافة العرض' : 'Add Offer'}
          </button>
        </form>

        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">{lang === 'ar' ? 'العرض' : 'Offer'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الإجمالي / المكافأة / الهامش' : 'Gross / User / Margin'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الدول' : 'Countries'}</th>
                <th className="p-3 text-end">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {offers.map((o) => (
                <tr key={o.id}>
                  <td className="p-3">
                    <div className="font-bold text-[#0F2854]">{o.titleAr}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {o.networkName} · #{o.externalOfferId}
                    </div>
                  </td>
                  <td className="p-3 font-mono tabular-nums">
                    ${(o.grossPayoutMinor / 100).toFixed(2)} / ${(o.userRewardMinor / 100).toFixed(2)} /{' '}
                    <span className="text-emerald-700 font-bold">${(o.platformMarginMinor / 100).toFixed(2)}</span>
                  </td>
                  <td className="p-3 font-mono text-[11px]">{o.allowedCountries.join(', ')}</td>
                  <td className="p-3 text-end">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/admin/cpa/offers/${o.id}`, {
                          method: 'PATCH',
                          tokenKey: 'qf_v2_admin',
                          body: { isActive: !o.isActive },
                        });
                        await load();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 font-bold"
                    >
                      {o.isActive ? 'إيقاف' : 'تفعيل'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === 'cpa_conversions') {
    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={async () => {
              const r = await apiRequest<{ conversionsApproved: number }>('/admin/cpa/conversions/approve-due', {
                method: 'POST',
                tokenKey: 'qf_v2_admin',
              });
              await load();
              onMutated();
              notify(true, `Approved ${r.data.conversionsApproved} due conversion(s)`);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'اعتماد التحويلات المستحقة' : 'Approve Due Conversions'}</span>
          </button>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">Conversion</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'المستخدم' : 'User'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'المكافأة / الهامش' : 'Reward / Margin'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-end">{lang === 'ar' ? 'إجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {conversions.map((c) => (
                <tr key={c.id}>
                  <td className="p-3">
                    <div className="font-bold text-[#0F2854]">{c.offerTitleAr}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {c.networkName} · {c.externalConversionId}
                    </div>
                  </td>
                  <td className="p-3 font-mono" dir="ltr">
                    {c.userEmail} ({c.countryCode})
                  </td>
                  <td className="p-3 font-mono">
                    ${(c.userRewardMinor / 100).toFixed(2)} / ${(c.platformMarginMinor / 100).toFixed(2)}
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 font-bold">{c.status}</span>
                  </td>
                  <td className="p-3 text-end">
                    <div className="inline-flex gap-1.5">
                      {c.status === 'pending' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/admin/cpa/conversions/${c.id}/approve`, {
                              method: 'POST',
                              tokenKey: 'qf_v2_admin',
                            });
                            await load();
                            onMutated();
                            notify(true, 'Conversion approved');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                        >
                          اعتماد
                        </button>
                      )}
                      {c.status !== 'chargeback' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/admin/cpa/conversions/${c.id}/chargeback`, {
                              method: 'POST',
                              tokenKey: 'qf_v2_admin',
                              body: { reason: 'Admin chargeback' },
                            });
                            await load();
                            onMutated();
                            notify(true, 'Chargeback reversed & fraud flag logged');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 font-bold"
                        >
                          Chargeback
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === 'advertising') {
    return (
      <div className="space-y-5">
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 font-bold flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>
            {lang === 'ar'
              ? 'فصل إعلاني صارم: جميع وحدات الإعلانات (بما فيها AdMob وAdsterra) للعرض فقط وممنوع برمجياً ربطها بأي مكافآت نقدية قابلة للسحب.'
              : 'Strict Ad Policy: Display ads (AdMob, Adsterra, etc.) are strictly decoupled from cashable user rewards.'}
          </span>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/admin/ads/placements', {
                method: 'POST',
                tokenKey: 'qf_v2_admin',
                body: {
                  name: adName,
                  provider: adProvider,
                  slot: adSlot,
                  platform: adProvider === 'admob' ? 'android' : 'web',
                  unitOrZoneId: adZoneId,
                  cashRewardCoupled: false,
                  policyVerified: true,
                  isEnabled: true,
                },
              });
              setAdName('');
              setAdZoneId('');
              await load();
              notify(true, 'Display ad placement created');
            } catch (err) {
              notify(false, err instanceof Error ? err.message : 'Failed');
            }
          }}
          className="rounded-2xl bg-white border border-slate-200 p-5 grid sm:grid-cols-5 gap-3"
        >
          <input
            type="text"
            required
            placeholder={lang === 'ar' ? 'اسم المساحة الإعلانية' : 'Placement Name'}
            value={adName}
            onChange={(e) => setAdName(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <select
            value={adProvider}
            onChange={(e) => setAdProvider(e.target.value as 'admob' | 'adsterra' | 'custom_display' | 'direct_sponsor')}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          >
            <option value="adsterra">Adsterra (Web)</option>
            <option value="admob">AdMob (Android Non-Cash)</option>
            <option value="custom_display">Custom Display</option>
            <option value="direct_sponsor">Direct Sponsor</option>
          </select>
          <select
            value={adSlot}
            onChange={(e) => setAdSlot(e.target.value as 'home_banner' | 'catalog_inline' | 'footer_native' | 'mobile_banner')}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          >
            <option value="home_banner">Home Banner</option>
            <option value="catalog_inline">Catalog Inline</option>
            <option value="footer_native">Footer Native</option>
            <option value="mobile_banner">Mobile Banner</option>
          </select>
          <input
            type="text"
            dir="ltr"
            placeholder="Ad Unit / Zone ID"
            value={adZoneId}
            onChange={(e) => setAdZoneId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F2854] text-white text-xs font-bold py-2"
          >
            <Megaphone className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'إضافة وحدة إعلانية' : 'Add Placement'}</span>
          </button>
        </form>

        <div className="grid sm:grid-cols-2 gap-4">
          {ads.map((a) => (
            <div key={a.id} className="rounded-2xl bg-white border border-slate-200 p-4 flex items-center justify-between gap-3">
              <div>
                <div className="font-bold text-sm text-[#0F2854]">{a.name}</div>
                <div className="text-xs text-slate-500 font-mono">
                  {a.provider} · {a.config.slot} · {a.config.unitOrZoneId || 'unassigned'}
                </div>
                <div className="text-[11px] text-emerald-700 font-bold mt-1">Cash Coupling: Disabled (Policy Locked)</div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await apiRequest(`/admin/ads/placements/${a.id}`, {
                    method: 'PATCH',
                    tokenKey: 'qf_v2_admin',
                    body: { isEnabled: !a.isEnabled },
                  });
                  await load();
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold ${a.isEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
              >
                {a.isEnabled ? 'مفعّل' : 'متوقف'}
              </button>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Tracking Pixels (Meta, TikTok, GA4) & SEO Settings
  return (
    <div className="grid lg:grid-cols-2 gap-6">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await apiRequest('/admin/marketing/pixels', {
              method: 'PUT',
              tokenKey: 'qf_v2_admin',
              body: {
                metaPixelId,
                metaEnabled,
                ...(metaCapiToken.trim() ? { metaCapiAccessToken: metaCapiToken.trim() } : {}),
                tiktokPixelId,
                tiktokEnabled,
                ga4MeasurementId: ga4Id,
                ga4Enabled,
              },
            });
            setMetaCapiToken('');
            notify(true, lang === 'ar' ? 'تم حفظ إعدادات البكسل والتحليلات بأمان' : 'Tracking pixels saved');
          } catch (err) {
            notify(false, err instanceof Error ? err.message : 'Save failed');
          }
        }}
        className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4"
      >
        <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[#1C4D8D]" />
          <span>Meta Pixel · TikTok Pixel · Google Analytics 4</span>
        </h2>

        <div className="space-y-2">
          <label className="flex items-center justify-between text-xs font-bold">
            <span>Meta Pixel ID</span>
            <input type="checkbox" checked={metaEnabled} onChange={(e) => setMetaEnabled(e.target.checked)} />
          </label>
          <input
            type="text"
            dir="ltr"
            placeholder="123456789012345"
            value={metaPixelId}
            onChange={(e) => setMetaPixelId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="password"
            dir="ltr"
            placeholder="Optional Meta CAPI Server Token (Encrypted at rest, never sent to frontend)"
            value={metaCapiToken}
            onChange={(e) => setMetaCapiToken(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
        </div>

        <div className="space-y-2">
          <label className="flex items-center justify-between text-xs font-bold">
            <span>TikTok Pixel ID</span>
            <input type="checkbox" checked={tiktokEnabled} onChange={(e) => setTiktokEnabled(e.target.checked)} />
          </label>
          <input
            type="text"
            dir="ltr"
            placeholder="C123456789ABCDEF"
            value={tiktokPixelId}
            onChange={(e) => setTiktokPixelId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
        </div>

        <div className="space-y-2">
          <label className="flex items-center justify-between text-xs font-bold">
            <span>Google Analytics 4 Measurement ID</span>
            <input type="checkbox" checked={ga4Enabled} onChange={(e) => setGa4Enabled(e.target.checked)} />
          </label>
          <input
            type="text"
            dir="ltr"
            placeholder="G-XXXXXXXXXX"
            value={ga4Id}
            onChange={(e) => setGa4Id(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
        </div>

        <button type="submit" className="w-full py-2.5 rounded-xl bg-[#0F2854] text-white text-xs font-bold">
          {lang === 'ar' ? 'حفظ البكسل والتحليلات' : 'Save Pixels & Analytics'}
        </button>
      </form>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await apiRequest('/admin/marketing/seo', {
              method: 'PUT',
              tokenKey: 'qf_v2_admin',
              body: { siteTitleAr: seoTitleAr, metaDescriptionAr: seoDescAr },
            });
            notify(true, lang === 'ar' ? 'تم تحديث إعدادات SEO بنجاح' : 'SEO settings updated');
          } catch (err) {
            notify(false, err instanceof Error ? err.message : 'SEO save failed');
          }
        }}
        className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4"
      >
        <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{lang === 'ar' ? 'إدارة SEO والبيانات الوصفية' : 'SEO Metadata Management'}</span>
        </h2>
        <div>
          <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'عنوان المنصة (عربي)' : 'Site Title (AR)'}</label>
          <input
            type="text"
            value={seoTitleAr}
            onChange={(e) => setSeoTitleAr(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'الوصف (Meta Description)' : 'Meta Description (AR)'}</label>
          <textarea
            rows={4}
            value={seoDescAr}
            onChange={(e) => setSeoDescAr(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
        </div>
        <button type="submit" className="w-full py-2.5 rounded-xl bg-[#1C4D8D] text-white text-xs font-bold">
          {lang === 'ar' ? 'حفظ إعدادات SEO' : 'Save SEO Metadata'}
        </button>
      </form>
    </div>
  );
}
