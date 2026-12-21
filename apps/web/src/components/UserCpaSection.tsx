'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Compass, ExternalLink, Info, ShieldAlert } from 'lucide-react';
import type { CurrencyDto, LanguageCode } from '@qashflow/shared';
import { convertUsdMinorToDisplay } from '@qashflow/shared';
import { apiRequest } from '@/lib/api';

interface CpaOfferView {
  id: string;
  networkName: string;
  externalOfferId: string;
  titleAr: string;
  titleEn: string;
  titleFr: string;
  instructionsAr: string;
  instructionsEn: string;
  instructionsFr: string;
  category: string;
  platform: string;
  userRewardMinor: number;
  userRewardFormatted: string;
  holdDays: number;
}

interface CpaConversionView {
  id: string;
  externalConversionId: string;
  offerTitleAr: string;
  offerTitleEn: string;
  networkName: string;
  userRewardMinor: number;
  status: string;
  holdUntil: string | null;
  createdAt: string;
}

export function UserCpaSection(props: {
  lang: LanguageCode;
  currency: CurrencyDto;
  notify: (ok: boolean, msg: string) => void;
}) {
  const { lang, currency, notify } = props;
  const [cpaEnabled, setCpaEnabled] = useState(true);
  const [offers, setOffers] = useState<CpaOfferView[]>([]);
  const [conversions, setConversions] = useState<CpaConversionView[]>([]);
  const [activeClick, setActiveClick] = useState<{ clickId: string; trackingUrl: string; holdDays: number } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fmt = (minor: number) => convertUsdMinorToDisplay(minor, currency, lang).formatted;

  const load = useCallback(async () => {
    try {
      const [ofRes, cvRes] = await Promise.all([
        apiRequest<{ cpaEnabledInCountry: boolean; offers: CpaOfferView[] }>('/cpa/offers', {
          tokenKey: 'qf_v2_user',
        }),
        apiRequest<CpaConversionView[]>('/cpa/conversions', { tokenKey: 'qf_v2_user' }),
      ]);
      setCpaEnabled(ofRes.data.cpaEnabledInCountry);
      setOffers(ofRes.data.offers);
      setConversions(cvRes.data);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load CPA offers');
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  async function startOffer(offerId: string) {
    setBusyId(offerId);
    try {
      const res = await apiRequest<{ clickId: string; trackingUrl: string; holdDays: number }>(
        `/cpa/offers/${offerId}/start`,
        { method: 'POST', tokenKey: 'qf_v2_user' }
      );
      setActiveClick(res.data);
      notify(true, lang === 'ar' ? 'تم تجهيز رابط تتبع المهمة بنجاح' : 'Offer tracking link generated');
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Could not start offer');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0F2854]">
            {lang === 'ar' ? 'المهام وعروض CPA المتاحة لبلدك' : 'CPA Offers & Online Tasks'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'ar'
              ? 'مصدر دخل إضافي مكمّل للتجارة الإلكترونية — تخضع التحويلات لمراجعة الشبكة وفترة التحقق قبل تحرير الرصيد.'
              : 'Secondary earning channel alongside E-Commerce — conversions clear to Available after network verification hold.'}
          </p>
        </div>
      </div>

      {!cpaEnabled && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-center gap-2 font-bold">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>
            {lang === 'ar'
              ? 'عروض CPA معطّلة حالياً في دولتك المختارة. يمكنك تحقيق دخل أعلى عبر تسويق المنتجات الملموسة والرقمية والخدمات!'
              : 'CPA offers are currently disabled in your selected country. Focus on Physical, Digital & Service affiliate sales!'}
          </span>
        </div>
      )}

      {activeClick && (
        <div className="rounded-2xl bg-[#EBF7FC] border border-[#BDE8F5] p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-1">
            <div className="font-extrabold text-[#0F2854] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#1C4D8D]" />
              <span>{lang === 'ar' ? 'معرّف التتبع جاهز:' : 'Click Tracking Ready:'}</span>
              <code className="font-mono">{activeClick.clickId}</code>
            </div>
            <div className="text-slate-600">
              {lang === 'ar'
                ? `فترة المراجعة المتوقعة: ${activeClick.holdDays} أيام بعد وصول تأكيد الشبكة (Postback).`
                : `Estimated verification hold: ${activeClick.holdDays} days after network Postback.`}
            </div>
          </div>
          <a
            href={activeClick.trackingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F2854] text-white font-bold"
          >
            <span>{lang === 'ar' ? 'فتح العرض الآن' : 'Open Offer'}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {cpaEnabled && offers.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center space-y-2">
          <Compass className="w-8 h-8 text-[#1C4D8D] mx-auto" />
          <div className="font-extrabold text-[#0F2854]">
            {lang === 'ar' ? 'لا توجد عروض CPA نشطة لدولتك حالياً' : 'No active CPA offers for your country right now'}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {lang === 'ar'
              ? 'يتم تفعيل شبكات CPA وعروضها من لوحة التحكم بعد التحقق من شروط الحوافز لكل شبكة.'
              : 'CPA networks and offers appear automatically once verified and enabled by platform operations.'}
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {offers.map((o) => (
            <div key={o.id} className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#EBF7FC] text-[#1C4D8D] font-bold">
                    {o.networkName} · {o.platform}
                  </span>
                  <span className="text-slate-500 font-semibold">
                    {lang === 'ar' ? `تحقق: ${o.holdDays} أيام` : `Hold: ${o.holdDays}d`}
                  </span>
                </div>
                <h2 className="font-extrabold text-base text-[#0F2854]">
                  {lang === 'ar' ? o.titleAr : lang === 'fr' ? o.titleFr : o.titleEn}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'ar' ? o.instructionsAr : lang === 'fr' ? o.instructionsFr : o.instructionsEn}
                </p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                <div>
                  <div className="text-[10px] text-slate-500">{lang === 'ar' ? 'مكافأتك' : 'Your Reward'}</div>
                  <div className="text-lg font-extrabold text-emerald-700 tabular-nums">{o.userRewardFormatted}</div>
                </div>
                <button
                  type="button"
                  disabled={busyId === o.id}
                  onClick={() => startOffer(o.id)}
                  className="px-4 py-2 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white text-xs font-bold"
                >
                  {busyId === o.id ? '...' : lang === 'ar' ? 'ابدأ المهمة' : 'Start Task'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* User Conversion History */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
        <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
          <Info className="w-4 h-4 text-[#1C4D8D]" />
          <span>{lang === 'ar' ? 'سجل تحويلات CPA الخاصة بك' : 'Your CPA Conversion History'}</span>
        </h2>
        {conversions.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            {lang === 'ar' ? 'لا توجد تحويلات CPA مسجّلة حتى الآن.' : 'No CPA conversions recorded yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 text-start">{lang === 'ar' ? 'العرض' : 'Offer'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الشبكة' : 'Network'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="py-2 text-end">{lang === 'ar' ? 'المكافأة' : 'Reward'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {conversions.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 font-bold text-[#0F2854]">
                      {lang === 'ar' ? c.offerTitleAr : c.offerTitleEn}
                    </td>
                    <td className="py-2.5 text-slate-500">{c.networkName}</td>
                    <td className="py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold ${
                          c.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-700'
                            : c.status === 'chargeback'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-end font-extrabold tabular-nums">{fmt(c.userRewardMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
