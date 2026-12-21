'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, CheckCircle2, FileText, HelpCircle, Lock, Send } from 'lucide-react';
import type { CurrencyDto, LanguageCode } from '@qashflow/shared';
import { convertUsdMinorToDisplay } from '@qashflow/shared';
import { apiRequest, newIdempotencyKey } from '@/lib/api';

interface PayoutProviderView {
  id: string;
  code: string;
  displayNameAr: string;
  displayNameEn: string;
  displayNameFr: string;
  feeFixedMinor: number;
  feeFixedFormatted: string;
  feePercent: number;
  effectiveMinMinor: number;
  effectiveMinFormatted: string;
  maxAmountMinor: number;
  maxAmountFormatted: string;
}

interface PayoutRow {
  id: string;
  providerCode: string;
  providerNameAr: string;
  providerNameEn: string;
  countryCode: string;
  currencyCode: string;
  requestedAmountMinor: number;
  feeAmountMinor: number;
  netPayoutMinor: number;
  destinationMasked: string;
  status: string;
  externalPayoutRef: string | null;
  reviewNote: string | null;
  createdAt: string;
}

interface SupportTicketRow {
  id: string;
  ticketNumber: string;
  category: string;
  subject: string;
  message: string;
  status: string;
  adminReply: string | null;
  createdAt: string;
}

export function UserPayoutSupportSections(props: {
  section: 'withdrawals' | 'support';
  lang: LanguageCode;
  currency: CurrencyDto;
  availableMinor: number;
  notify: (ok: boolean, msg: string) => void;
  onWalletChanged: () => void;
}) {
  const { section, lang, currency, availableMinor, notify, onWalletChanged } = props;
  const fmt = (m: number) => convertUsdMinorToDisplay(m, currency, lang).formatted;

  const [providers, setProviders] = useState<PayoutProviderView[]>([]);
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);
  const [selectedProvId, setSelectedProvId] = useState('');
  const [amountUsd, setAmountUsd] = useState('20');
  const [destination, setDestination] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statementJson, setStatementJson] = useState<string | null>(null);

  // Support state
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [ticketCat, setTicketCat] = useState<'payout' | 'order' | 'affiliate' | 'cpa' | 'account' | 'other'>('payout');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMsg, setTicketMsg] = useState('');

  const load = useCallback(async () => {
    try {
      if (section === 'withdrawals') {
        const [pRes, listRes] = await Promise.all([
          apiRequest<{ providers: PayoutProviderView[] }>('/payouts/providers', { tokenKey: 'qf_v2_user' }),
          apiRequest<PayoutRow[]>('/payouts', { tokenKey: 'qf_v2_user' }),
        ]);
        setProviders(pRes.data.providers);
        setPayouts(listRes.data);
        if (!selectedProvId && pRes.data.providers[0]) {
          setSelectedProvId(pRes.data.providers[0].id);
        }
      } else {
        const res = await apiRequest<SupportTicketRow[]>('/support/tickets', { tokenKey: 'qf_v2_user' });
        setTickets(res.data);
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load section');
    }
  }, [section, notify, selectedProvId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (section === 'withdrawals') {
    const activeProv = providers.find((p) => p.id === selectedProvId);
    const amountMinor = Math.round(Number(amountUsd || 0) * 100);
    const estFeeMinor = activeProv
      ? activeProv.feeFixedMinor + Math.round((amountMinor * activeProv.feePercent) / 100)
      : 0;
    const estNetMinor = Math.max(0, amountMinor - estFeeMinor);

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-[#0F2854]">
              {lang === 'ar' ? 'سحب الأرباح ووسائل الدفع حسب دولتك' : 'Withdrawals & Country Payout Methods'}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {lang === 'ar'
                ? 'وسائل السحب المعروضة مخصّصة تلقائياً لبلدك ومرخّصة قانونياً — يتم حجز المبلغ ذرياً في الدفتر المزدوج.'
                : 'Available payout rails are automatically filtered for your country and compliance status.'}
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              const res = await apiRequest<Record<string, unknown>>('/payouts/statement', { tokenKey: 'qf_v2_user' });
              setStatementJson(JSON.stringify(res.data, null, 2));
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-[#0F2854]"
          >
            <FileText className="w-4 h-4 text-[#1C4D8D]" />
            <span>{lang === 'ar' ? 'كشف الحساب المحاسبي' : 'Account Statement'}</span>
          </button>
        </div>

        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Request Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!selectedProvId) return;
              setSubmitting(true);
              try {
                await apiRequest('/payouts/request', {
                  method: 'POST',
                  tokenKey: 'qf_v2_user',
                  idempotencyKey: newIdempotencyKey('wd_req'),
                  body: {
                    paymentProviderId: selectedProvId,
                    amountMinor,
                    destination,
                  },
                });
                setDestination('');
                await load();
                onWalletChanged();
                notify(true, lang === 'ar' ? 'تم تسجيل طلب السحب وحجز المبلغ في الدفتر المحاسبي' : 'Withdrawal request submitted');
              } catch (err) {
                notify(false, err instanceof Error ? err.message : 'Withdrawal failed');
              } finally {
                setSubmitting(false);
              }
            }}
            className="lg:col-span-5 rounded-2xl bg-white border border-slate-200 p-6 space-y-4"
          >
            <div className="rounded-xl bg-[#0F2854] text-white p-4">
              <div className="text-[11px] text-[#BDE8F5]">{lang === 'ar' ? 'الرصيد المتاح للسحب' : 'Available Balance'}</div>
              <div className="text-2xl font-extrabold mt-1 tabular-nums">{fmt(availableMinor)}</div>
              <div className="text-[11px] text-[#BDE8F5]/80 font-mono" dir="ltr">
                ${(availableMinor / 100).toFixed(2)} USD
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">
                {lang === 'ar' ? 'وسيلة السحب المتاحة لدولتك' : 'Payout Method'}
              </label>
              <select
                value={selectedProvId}
                onChange={(e) => setSelectedProvId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {lang === 'ar' ? p.displayNameAr : lang === 'fr' ? p.displayNameFr : p.displayNameEn}
                  </option>
                ))}
              </select>
              {activeProv && (
                <div className="text-[11px] text-slate-500 mt-1.5">
                  {lang === 'ar' ? 'الحد الأدنى:' : 'Min:'} {activeProv.effectiveMinFormatted} ·{' '}
                  {lang === 'ar' ? 'الرسوم:' : 'Fee:'} {activeProv.feeFixedFormatted}
                  {activeProv.feePercent > 0 ? ` + ${activeProv.feePercent}%` : ''}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">
                {lang === 'ar' ? 'المبلغ المطلوب (بالدولار الأساسي USD)' : 'Withdrawal Amount (USD Base)'}
              </label>
              <input
                type="number"
                step="0.5"
                min={1}
                required
                dir="ltr"
                value={amountUsd}
                onChange={(e) => setAmountUsd(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono"
              />
              {amountMinor > 0 && (
                <div className="text-[11px] text-emerald-700 font-bold mt-1">
                  {lang === 'ar' ? 'صافي التحويل المتوقع:' : 'Est. Net Payout:'} {fmt(estNetMinor)}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">
                {lang === 'ar' ? 'وجهة الاستلام (رقم D17 / Flouci / RIB / IBAN)' : 'Payout Destination (D17 / Flouci / IBAN)'}
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                placeholder="TN59 1000 ... / D17 Phone"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono"
              />
              <div className="flex items-center gap-1 text-[10px] text-slate-500 mt-1">
                <Lock className="w-3 h-3" />
                <span>{lang === 'ar' ? 'يُشفّر رقم حسابك بـ AES-256-GCM ولا يُعرض كاملاً أبداً.' : 'Encrypted at rest with AES-256-GCM.'}</span>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedProvId}
              className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-[#1C4D8D] hover:bg-[#0F2854] text-white font-extrabold text-xs disabled:opacity-50"
            >
              <Banknote className="w-4 h-4" />
              <span>{submitting ? '...' : lang === 'ar' ? 'تقديم طلب السحب الآن' : 'Submit Withdrawal Request'}</span>
            </button>
          </form>

          {/* Payout History */}
          <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
            <h2 className="font-extrabold text-base text-[#0F2854]">
              {lang === 'ar' ? 'سجل طلبات السحب' : 'Withdrawal History'}
            </h2>
            {payouts.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                {lang === 'ar' ? 'لا توجد طلبات سحب مسجّلة حتى الآن.' : 'No withdrawal requests yet.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 text-start">{lang === 'ar' ? 'الوسيلة والوجهة' : 'Method & Destination'}</th>
                      <th className="py-2 text-start">{lang === 'ar' ? 'الصافي / الرسوم' : 'Net / Fee'}</th>
                      <th className="py-2 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="py-2 text-end">{lang === 'ar' ? 'المرجع' : 'Ref'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payouts.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5">
                          <div className="font-bold text-[#0F2854]">
                            {lang === 'ar' ? p.providerNameAr : p.providerNameEn}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500" dir="ltr">
                            {p.destinationMasked}
                          </div>
                        </td>
                        <td className="py-2.5 tabular-nums">
                          <div className="font-extrabold text-[#0F2854]">{fmt(p.netPayoutMinor)}</div>
                          <div className="text-[10px] text-slate-500">Fee: {fmt(p.feeAmountMinor)}</div>
                        </td>
                        <td className="py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full font-bold ${
                              p.status === 'paid'
                                ? 'bg-emerald-50 text-emerald-700'
                                : p.status === 'rejected'
                                  ? 'bg-red-50 text-red-700'
                                  : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-end font-mono text-[11px] text-slate-500" dir="ltr">
                          {p.externalPayoutRef || p.reviewNote || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {statementJson && (
          <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-extrabold text-sm text-[#0F2854]">
                {lang === 'ar' ? 'كشف الحساب المحاسبي التفصيلي (JSON)' : 'Account Statement Snapshot'}
              </span>
              <button type="button" onClick={() => setStatementJson(null)} className="text-xs font-bold text-slate-500">
                ×
              </button>
            </div>
            <pre className="text-[11px] font-mono bg-slate-50 p-4 rounded-xl max-h-64 overflow-auto" dir="ltr">
              {statementJson}
            </pre>
          </div>
        )}
      </div>
    );
  }

  // Support Tickets Section
  return (
    <div className="grid lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const res = await apiRequest<{ ticketNumber: string }>('/support/tickets', {
              method: 'POST',
              tokenKey: 'qf_v2_user',
              body: { category: ticketCat, subject: ticketSubject, message: ticketMsg },
            });
            setTicketSubject('');
            setTicketMsg('');
            await load();
            notify(true, `تم فتح التذكرة بنجاح (${res.data.ticketNumber})`);
          } catch (err) {
            notify(false, err instanceof Error ? err.message : 'Ticket submission failed');
          }
        }}
        className="lg:col-span-5 rounded-2xl bg-white border border-slate-200 p-6 space-y-4"
      >
        <h1 className="text-xl font-extrabold text-[#0F2854] flex items-center gap-2">
          <HelpCircle className="w-5 h-5 text-[#1C4D8D]" />
          <span>{lang === 'ar' ? 'مركز الدعم الفني' : 'Support Center'}</span>
        </h1>
        <div>
          <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'القسم' : 'Category'}</label>
          <select
            value={ticketCat}
            onChange={(e) => setTicketCat(e.target.value as typeof ticketCat)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs"
          >
            <option value="payout">{lang === 'ar' ? 'السحوبات والمدفوعات' : 'Withdrawals & Payments'}</option>
            <option value="order">{lang === 'ar' ? 'الطلبات والشحن' : 'Orders & Shipping'}</option>
            <option value="affiliate">{lang === 'ar' ? 'التسويق بالعمولة والفريق' : 'Affiliate & Team'}</option>
            <option value="cpa">{lang === 'ar' ? 'عروض CPA' : 'CPA Offers'}</option>
            <option value="account">{lang === 'ar' ? 'الحساب والتوثيق' : 'Account & Profile'}</option>
          </select>
        </div>
        <input
          type="text"
          required
          placeholder={lang === 'ar' ? 'عنوان المشكلة أو الاستفسار' : 'Subject'}
          value={ticketSubject}
          onChange={(e) => setTicketSubject(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
        />
        <textarea
          required
          rows={4}
          placeholder={lang === 'ar' ? 'اشرح طلبك بالتفصيل مع رقم الطلب أو السحب إن وجد...' : 'Describe your inquiry...'}
          value={ticketMsg}
          onChange={(e) => setTicketMsg(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
        />
        <button
          type="submit"
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#0F2854] text-white text-xs font-bold"
        >
          <Send className="w-4 h-4" />
          <span>{lang === 'ar' ? 'إرسال تذكرة الدعم' : 'Submit Ticket'}</span>
        </button>
      </form>

      <div className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
        <h2 className="font-extrabold text-base text-[#0F2854]">
          {lang === 'ar' ? 'تذاكر الدعم الخاصة بك' : 'Your Support Tickets'}
        </h2>
        {tickets.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            {lang === 'ar' ? 'لم تقم بفتح أي تذكرة دعم بعد.' : 'No support tickets yet.'}
          </p>
        ) : (
          <div className="space-y-3">
            {tickets.map((t) => (
              <div key={t.id} className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#1C4D8D]">{t.ticketNumber} · {t.category}</span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 font-bold">{t.status}</span>
                </div>
                <div className="font-extrabold text-sm text-[#0F2854]">{t.subject}</div>
                <p className="text-slate-600">{t.message}</p>
                {t.adminReply && (
                  <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-emerald-900 flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <strong>{lang === 'ar' ? 'رد فريق الدعم:' : 'Support Reply:'}</strong> {t.adminReply}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
