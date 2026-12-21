'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, CheckCircle2, CreditCard, Globe2, HelpCircle, Mail } from 'lucide-react';
import type { LanguageCode } from '@qashflow/shared';
import { apiRequest } from '@/lib/api';

export type AdminPhase5Tab = 'withdrawals' | 'payments' | 'support_ops';

interface AdminPayoutRow {
  id: string;
  userEmail: string;
  fullName: string;
  providerCode: string;
  providerNameAr: string;
  countryCode: string;
  requestedAmountMinor: number;
  feeAmountMinor: number;
  netPayoutMinor: number;
  destinationMasked: string;
  status: string;
  riskScore: number;
  externalPayoutRef: string | null;
}

interface AdminProviderRow {
  id: string;
  code: string;
  displayNameAr: string;
  displayNameEn: string;
  adapterKey: string;
  isCrypto: boolean;
  supportedCountries: string[];
  feeFixedMinor: number;
  feePercent: number;
  minAmountMinor: number;
  complianceVerified: boolean;
  isActive: boolean;
}

interface AdminTicketRow {
  id: string;
  ticketNumber: string;
  userEmail: string;
  fullName: string;
  category: string;
  subject: string;
  message: string;
  status: string;
  adminReply: string | null;
}

export function AdminPayoutOpsSections(props: {
  section: AdminPhase5Tab;
  lang: LanguageCode;
  notify: (ok: boolean, msg: string) => void;
  onMutated: () => void;
}) {
  const { section, lang, notify, onMutated } = props;
  const [payouts, setPayouts] = useState<AdminPayoutRow[]>([]);
  const [providers, setProviders] = useState<AdminProviderRow[]>([]);
  const [tickets, setTickets] = useState<AdminTicketRow[]>([]);

  // Email settings state
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [fromEmail, setFromEmail] = useState('noreply@qashflow.app');
  const [emailEnabled, setEmailEnabled] = useState(false);

  // Translation override form
  const [trKey, setTrKey] = useState('');
  const [trAr, setTrAr] = useState('');
  const [trEn, setTrEn] = useState('');
  const [trFr, setTrFr] = useState('');

  const load = useCallback(async () => {
    try {
      if (section === 'withdrawals') {
        const res = await apiRequest<AdminPayoutRow[]>('/admin/payouts', { tokenKey: 'qf_v2_admin' });
        setPayouts(res.data);
      } else if (section === 'payments') {
        const res = await apiRequest<AdminProviderRow[]>('/admin/payments/providers', { tokenKey: 'qf_v2_admin' });
        setProviders(res.data);
      } else if (section === 'support_ops') {
        const [tk, em] = await Promise.all([
          apiRequest<AdminTicketRow[]>('/admin/support/tickets', { tokenKey: 'qf_v2_admin' }),
          apiRequest<{
            smtpHost: string;
            smtpPort: number;
            smtpUser: string;
            fromEmail: string;
            isEnabled: boolean;
          }>('/admin/email-settings', { tokenKey: 'qf_v2_admin' }),
        ]);
        setTickets(tk.data);
        setSmtpHost(em.data.smtpHost);
        setSmtpPort(String(em.data.smtpPort));
        setSmtpUser(em.data.smtpUser);
        setFromEmail(em.data.fromEmail);
        setEmailEnabled(em.data.isEnabled);
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load Phase 5 admin module');
    }
  }, [section, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  if (section === 'withdrawals') {
    return (
      <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
            <tr>
              <th className="p-3 text-start">{lang === 'ar' ? 'المستخدم والمخاطر' : 'User & Risk'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'الوسيلة والوجهة' : 'Provider & Dest'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'المطلوب / الصافي' : 'Gross / Net'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
              <th className="p-3 text-end">{lang === 'ar' ? 'التنفيذ المالي' : 'Finance Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {payouts.map((p) => (
              <tr key={p.id}>
                <td className="p-3">
                  <div className="font-bold text-[#0F2854]">{p.fullName} ({p.countryCode})</div>
                  <div className="font-mono text-[11px] text-slate-500" dir="ltr">
                    {p.userEmail} · Risk {p.riskScore}/100
                  </div>
                </td>
                <td className="p-3">
                  <div className="font-bold">{p.providerNameAr}</div>
                  <div className="font-mono text-[11px] text-slate-500" dir="ltr">{p.destinationMasked}</div>
                </td>
                <td className="p-3 font-mono tabular-nums">
                  ${(p.requestedAmountMinor / 100).toFixed(2)} →{' '}
                  <strong className="text-emerald-700">${(p.netPayoutMinor / 100).toFixed(2)}</strong>
                </td>
                <td className="p-3">
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold ${
                      p.status === 'paid'
                        ? 'bg-emerald-50 text-emerald-700'
                        : p.status === 'risk_review'
                          ? 'bg-red-50 text-red-700'
                          : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {p.status}
                  </span>
                </td>
                <td className="p-3 text-end">
                  {['pending', 'risk_review', 'approved', 'processing'].includes(p.status) ? (
                    <div className="inline-flex gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/payouts/${p.id}/settle`, {
                            method: 'POST',
                            tokenKey: 'qf_v2_admin',
                            body: { externalPayoutRef: `BANK-REF-${Date.now().toString().slice(-6)}`, reviewNote: 'Settled by Finance' },
                          });
                          await load();
                          onMutated();
                          notify(true, 'Payout settled in Double-Entry Ledger');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        <Banknote className="w-3.5 h-3.5" />
                        <span>تسوية ودفع</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/payouts/${p.id}/reject`, {
                            method: 'POST',
                            tokenKey: 'qf_v2_admin',
                            body: { reviewNote: 'Rejected — refunded to Available' },
                          });
                          await load();
                          onMutated();
                          notify(true, 'Payout rejected & full balance refunded');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 font-bold"
                      >
                        رفض وإرجاع
                      </button>
                    </div>
                  ) : (
                    <span className="font-mono text-slate-400">{p.externalPayoutRef || p.status}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (section === 'payments') {
    return (
      <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
            <tr>
              <th className="p-3 text-start">{lang === 'ar' ? 'وسيلة الدفع' : 'Provider'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'الدول المدعومة' : 'Countries'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'الرسوم / الحد الأدنى' : 'Fees / Min'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'الامتثال' : 'Compliance'}</th>
              <th className="p-3 text-end">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {providers.map((p) => (
              <tr key={p.id}>
                <td className="p-3">
                  <div className="font-bold text-[#0F2854] flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-[#1C4D8D]" />
                    <span>{p.displayNameAr}</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    {p.code} · {p.adapterKey}
                  </div>
                </td>
                <td className="p-3 font-mono text-[11px]">{p.supportedCountries.join(', ')}</td>
                <td className="p-3 font-mono tabular-nums">
                  ${(p.feeFixedMinor / 100).toFixed(2)} + {p.feePercent}% · Min ${(p.minAmountMinor / 100).toFixed(2)}
                </td>
                <td className="p-3">
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold ${
                      p.complianceVerified ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {p.complianceVerified ? 'Verified' : 'Locked'}
                  </span>
                </td>
                <td className="p-3 text-end">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiRequest(`/admin/payments/providers/${p.id}`, {
                          method: 'PATCH',
                          tokenKey: 'qf_v2_admin',
                          body: { isActive: !p.isActive },
                        });
                        await load();
                        notify(true, 'Provider updated');
                      } catch (err) {
                        notify(false, err instanceof Error ? err.message : 'Compliance verification required');
                      }
                    }}
                    className="px-3 py-1 rounded-lg border border-slate-200 font-bold"
                  >
                    {p.isActive ? 'تعطيل' : 'تفعيل'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  // Support Tickets, Translations & Email Settings
  return (
    <div className="space-y-6">
      {/* Support Tickets Desk */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
        <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-[#1C4D8D]" />
          <span>{lang === 'ar' ? 'تذاكر الدعم الفني' : 'Support Tickets Desk'}</span>
        </h2>
        {tickets.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد تذاكر دعم مفتوحة حالياً.</p>
        ) : (
          <div className="space-y-2.5">
            {tickets.map((t) => (
              <div key={t.id} className="rounded-xl border border-slate-200 p-3.5 text-xs flex flex-wrap justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-mono font-bold text-[#1C4D8D]">
                    {t.ticketNumber} · {t.fullName} ({t.userEmail}) · {t.status}
                  </div>
                  <div className="font-bold text-[#0F2854]">{t.subject}</div>
                  <div className="text-slate-600">{t.message}</div>
                </div>
                {t.status !== 'resolved' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/admin/support/tickets/${t.id}`, {
                        method: 'PATCH',
                        tokenKey: 'qf_v2_admin',
                        body: { status: 'resolved', adminReply: 'تمت معالجة طلبك بنجاح من فريق دعم QashFlow Rewards.' },
                      });
                      await load();
                      notify(true, `Resolved ${t.ticketNumber}`);
                    }}
                    className="h-fit px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                  >
                    رد وإغلاق
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Email SMTP Settings */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/admin/email-settings', {
                method: 'PUT',
                tokenKey: 'qf_v2_admin',
                body: {
                  smtpHost,
                  smtpPort: Number(smtpPort),
                  smtpSecure: Number(smtpPort) === 465,
                  smtpUser,
                  ...(smtpPass.trim() ? { smtpPassword: smtpPass.trim() } : {}),
                  fromEmail,
                  fromName: 'QashFlow Rewards',
                  isEnabled: emailEnabled,
                },
              });
              setSmtpPass('');
              notify(true, 'تم حفظ إعدادات البريد الإلكتروني (كلمة المرور مشفّرة)');
            } catch (err) {
              notify(false, err instanceof Error ? err.message : 'Failed');
            }
          }}
          className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3"
        >
          <h2 className="font-extrabold text-sm text-[#0F2854] flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#1C4D8D]" />
            <span>{lang === 'ar' ? 'إعدادات البريد الإلكتروني (SMTP)' : 'Transactional Email Settings'}</span>
          </h2>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              required
              dir="ltr"
              placeholder="smtp.provider.com"
              value={smtpHost}
              onChange={(e) => setSmtpHost(e.target.value)}
              className="col-span-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
            />
            <input
              type="number"
              required
              dir="ltr"
              value={smtpPort}
              onChange={(e) => setSmtpPort(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
            />
          </div>
          <input
            type="text"
            required
            dir="ltr"
            placeholder="SMTP Username"
            value={smtpUser}
            onChange={(e) => setSmtpUser(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="password"
            dir="ltr"
            placeholder="SMTP Password (Encrypted at rest)"
            value={smtpPass}
            onChange={(e) => setSmtpPass(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="email"
            required
            dir="ltr"
            value={fromEmail}
            onChange={(e) => setFromEmail(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <label className="flex items-center gap-2 text-xs font-bold">
            <input type="checkbox" checked={emailEnabled} onChange={(e) => setEmailEnabled(e.target.checked)} />
            <span>{lang === 'ar' ? 'تفعيل الإرسال عبر SMTP' : 'Enable SMTP Dispatch'}</span>
          </label>
          <button type="submit" className="w-full py-2 rounded-xl bg-[#0F2854] text-white text-xs font-bold">
            حفظ إعدادات البريد
          </button>
        </form>

        {/* Dynamic Translation Overrides */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/admin/translations', {
                method: 'PUT',
                tokenKey: 'qf_v2_admin',
                body: { key: trKey, valueAr: trAr, valueEn: trEn, valueFr: trFr },
              });
              setTrKey('');
              setTrAr('');
              setTrEn('');
              setTrFr('');
              notify(true, 'تم حفظ الترجمة الديناميكية');
            } catch (err) {
              notify(false, err instanceof Error ? err.message : 'Failed');
            }
          }}
          className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3"
        >
          <h2 className="font-extrabold text-sm text-[#0F2854] flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-[#1C4D8D]" />
            <span>{lang === 'ar' ? 'إدارة الترجمات الديناميكية (AR / EN / FR)' : 'Dynamic Translation Manager'}</span>
          </h2>
          <input
            type="text"
            required
            dir="ltr"
            placeholder="key (e.g. hero.banner)"
            value={trKey}
            onChange={(e) => setTrKey(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="text"
            required
            placeholder="النص بالعربية"
            value={trAr}
            onChange={(e) => setTrAr(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="English text"
            value={trEn}
            onChange={(e) => setTrEn(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Texte français"
            value={trFr}
            onChange={(e) => setTrFr(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-[#1C4D8D] text-white text-xs font-bold"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>حفظ الترجمة</span>
          </button>
        </form>
      </div>
    </div>
  );
}
