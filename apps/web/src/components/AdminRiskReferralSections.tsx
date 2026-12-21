'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bell, GitBranch, Send, ShieldAlert } from 'lucide-react';
import type { LanguageCode } from '@qashflow/shared';
import { apiRequest } from '@/lib/api';

export type AdminPhase4Tab = 'referrals' | 'fraud' | 'notifications';

interface ReferralAnalytics {
  settings: {
    enabled: boolean;
    maxLevels: number;
    level1Pct: number;
    level2Pct: number;
    level3Pct: number;
    maxMarginAllocationPct: number;
    codClearingHours: number;
    digitalRefundWindowDays: number;
    cpaHoldDays: number;
  };
  totals: {
    totalReferralEdges: number;
    level1Edges: number;
    level2Edges: number;
    level3Edges: number;
    pendingCommissionsMinor: number;
    availableCommissionsMinor: number;
    reversedCommissionsMinor: number;
  };
  topSalesLeaders: Array<{
    userId: string;
    email: string;
    fullName: string;
    countryCode: string;
    teamSize: number;
    earnedMinor: number;
    qualifiedSalesEvents: number;
  }>;
}

interface FraudSummary {
  openFlags: number;
  highSeverityOpenFlags: number;
  confirmedFraudCount: number;
  falsePositiveCount: number;
  highRiskUsers: Array<{ id: string; email: string; fullName: string; riskScore: number; status: string }>;
}

interface FraudFlagRow {
  id: string;
  userId: string | null;
  userEmail: string | null;
  fullName: string | null;
  userStatus: string | null;
  userRiskScore: number | null;
  ruleCode: string;
  severity: string;
  scoreDelta: number;
  signals: Record<string, unknown>;
  resolutionStatus: string;
  createdAt: string;
}

export function AdminRiskReferralSections(props: {
  section: AdminPhase4Tab;
  lang: LanguageCode;
  notify: (ok: boolean, msg: string) => void;
  onMutated: () => void;
}) {
  const { section, lang, notify, onMutated } = props;

  const [refAnalytics, setRefAnalytics] = useState<ReferralAnalytics | null>(null);
  const [l1Pct, setL1Pct] = useState('10');
  const [l2Pct, setL2Pct] = useState('5');
  const [l3Pct, setL3Pct] = useState('2');
  const [maxMarginPct, setMaxMarginPct] = useState('85');

  const [fraudSummary, setFraudSummary] = useState<FraudSummary | null>(null);
  const [fraudFlags, setFraudFlags] = useState<FraudFlagRow[]>([]);

  // Notification Dispatch Form
  const [notifCategory, setNotifCategory] = useState('announcement');
  const [notifCountry, setNotifCountry] = useState('');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');

  const load = useCallback(async () => {
    try {
      if (section === 'referrals') {
        const res = await apiRequest<ReferralAnalytics>('/admin/referrals/analytics', { tokenKey: 'qf_v2_admin' });
        setRefAnalytics(res.data);
        setL1Pct(String(res.data.settings.level1Pct));
        setL2Pct(String(res.data.settings.level2Pct));
        setL3Pct(String(res.data.settings.level3Pct));
        setMaxMarginPct(String(res.data.settings.maxMarginAllocationPct));
      } else if (section === 'fraud') {
        const [sum, fl] = await Promise.all([
          apiRequest<FraudSummary>('/admin/fraud/summary', { tokenKey: 'qf_v2_admin' }),
          apiRequest<FraudFlagRow[]>('/admin/fraud/flags', { tokenKey: 'qf_v2_admin' }),
        ]);
        setFraudSummary(sum.data);
        setFraudFlags(fl.data);
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load Phase 4 admin view');
    }
  }, [section, notify]);

  useEffect(() => {
    void load();
  }, [load]);

  if (section === 'referrals' && refAnalytics) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: 'روابط الإحالة (L1 / L2 / L3)', val: `${refAnalytics.totals.level1Edges} / ${refAnalytics.totals.level2Edges} / ${refAnalytics.totals.level3Edges}` },
            { label: 'عمولات إحالة معلّقة', val: `$${(refAnalytics.totals.pendingCommissionsMinor / 100).toFixed(2)}` },
            { label: 'عمولات إحالة معتمدة', val: `$${(refAnalytics.totals.availableCommissionsMinor / 100).toFixed(2)}` },
            { label: 'عمولات إحالة معكوسة', val: `$${(refAnalytics.totals.reversedCommissionsMinor / 100).toFixed(2)}` },
          ].map((k) => (
            <div key={k.label} className="rounded-2xl bg-white border border-slate-200 p-4">
              <div className="text-[11px] text-slate-500 font-semibold">{k.label}</div>
              <div className="text-xl font-extrabold text-[#0F2854] mt-1 tabular-nums">{k.val}</div>
            </div>
          ))}
        </div>

        {/* Referral Commission Policy Editor */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await apiRequest('/admin/referrals/settings', {
                method: 'PUT',
                tokenKey: 'qf_v2_admin',
                body: {
                  level1Pct: Number(l1Pct),
                  level2Pct: Number(l2Pct),
                  level3Pct: Number(l3Pct),
                  maxMarginAllocationPct: Number(maxMarginPct),
                },
              });
              await load();
              onMutated();
              notify(true, lang === 'ar' ? 'تم تحديث نسب عمولات الإحالة وتوثيقها في سجل التدقيق' : 'Referral rates updated');
            } catch (err) {
              notify(false, err instanceof Error ? err.message : 'Update failed');
            }
          }}
          className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4"
        >
          <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#1C4D8D]" />
            <span>{lang === 'ar' ? 'إعدادات نسب عمولة الإحالة (المبيعات المؤهلة فقط)' : '3-Level Sales Commission Settings'}</span>
          </h2>
          <div className="grid sm:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-xs font-bold mb-1">Level 1 (%)</label>
              <input
                type="number"
                step="0.5"
                value={l1Pct}
                onChange={(e) => setL1Pct(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Level 2 (%)</label>
              <input
                type="number"
                step="0.5"
                value={l2Pct}
                onChange={(e) => setL2Pct(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Level 3 (%)</label>
              <input
                type="number"
                step="0.5"
                value={l3Pct}
                onChange={(e) => setL3Pct(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Max Margin Cap (%)</label>
              <input
                type="number"
                value={maxMarginPct}
                onChange={(e) => setMaxMarginPct(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
              />
            </div>
            <button type="submit" className="py-2 px-4 rounded-xl bg-[#0F2854] text-white text-xs font-bold">
              {lang === 'ar' ? 'حفظ النسب' : 'Save Rates'}
            </button>
          </div>
          <p className="text-[11px] text-emerald-700 font-bold">
            Anti-Pyramid Lock: signupBonusMinor = 0 · depositCommissionPct = 0 (enforced on server)
          </p>
        </form>

        {/* Top Sales Leaders Table */}
        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">{lang === 'ar' ? 'القائد' : 'Leader'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'حجم الفريق' : 'Team Size'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'عمليات بيع مؤهلة' : 'Qualified Sales'}</th>
                <th className="p-3 text-end">{lang === 'ar' ? 'عمولات الإحالة' : 'Referral Earnings'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {refAnalytics.topSalesLeaders.map((l) => (
                <tr key={l.userId}>
                  <td className="p-3">
                    <div className="font-bold text-[#0F2854]">{l.fullName} ({l.countryCode})</div>
                    <div className="font-mono text-[11px] text-slate-500" dir="ltr">{l.email}</div>
                  </td>
                  <td className="p-3 font-bold tabular-nums">{l.teamSize}</td>
                  <td className="p-3 tabular-nums">{l.qualifiedSalesEvents}</td>
                  <td className="p-3 text-end font-mono font-bold text-emerald-700">
                    ${(l.earnedMinor / 100).toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === 'fraud') {
    return (
      <div className="space-y-5">
        {fraudSummary && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'تنبيهات مفتوحة', val: fraudSummary.openFlags },
              { label: 'تنبيهات عالية الخطورة', val: fraudSummary.highSeverityOpenFlags },
              { label: 'احتيال مؤكد', val: fraudSummary.confirmedFraudCount },
              { label: 'إنذارات كاذبة (False Positive)', val: fraudSummary.falsePositiveCount },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl bg-white border border-slate-200 p-4">
                <div className="text-[11px] text-slate-500 font-semibold">{k.label}</div>
                <div className="text-2xl font-extrabold text-[#0F2854] mt-1 tabular-nums">{k.val}</div>
              </div>
            ))}
          </div>
        )}

        <div className="rounded-xl bg-[#EBF7FC] border border-[#BDE8F5] px-4 py-3 text-xs text-[#0F2854] flex items-center gap-2 font-bold">
          <ShieldAlert className="w-4 h-4 text-[#1C4D8D] shrink-0" />
          <span>
            {lang === 'ar'
              ? 'سياسة مكافحة الاحتيال: التقييم يعتمد على إشارات متعددة (جهاز مشفّر + سلوك + مرتجعات + حلقات إحالة) ولا يتم إدانة أي مستخدم بسبب IP وحده.'
              : 'Multi-Signal Fraud Policy: Never judges by IP alone; False Positive resolution automatically restores the user’s risk score.'}
          </span>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">Rule & Severity</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'المستخدم والخطورة' : 'User & Risk'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-end">{lang === 'ar' ? 'قرار المخاطر' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fraudFlags.map((f) => (
                <tr key={f.id}>
                  <td className="p-3">
                    <div className="font-mono font-bold text-[#0F2854]">{f.ruleCode}</div>
                    <span
                      className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        f.severity === 'high' || f.severity === 'critical'
                          ? 'bg-red-50 text-red-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {f.severity} (+{f.scoreDelta})
                    </span>
                  </td>
                  <td className="p-3">
                    <div className="font-bold">{f.fullName || 'Unassigned'}</div>
                    <div className="font-mono text-[11px] text-slate-500" dir="ltr">
                      {f.userEmail || '—'} · Risk: {f.userRiskScore ?? 0}/100 ({f.userStatus || '—'})
                    </div>
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 font-bold">{f.resolutionStatus}</span>
                  </td>
                  <td className="p-3 text-end">
                    {f.resolutionStatus === 'open' || f.resolutionStatus === 'investigating' ? (
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/admin/fraud/flags/${f.id}/resolve`, {
                              method: 'PATCH',
                              tokenKey: 'qf_v2_admin',
                              body: { resolutionStatus: 'false_positive', note: 'Verified safe user' },
                            });
                            await load();
                            onMutated();
                            notify(true, 'Marked False Positive — risk score restored');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold"
                        >
                          إنذار كاذب
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/admin/fraud/flags/${f.id}/resolve`, {
                              method: 'PATCH',
                              tokenKey: 'qf_v2_admin',
                              body: {
                                resolutionStatus: 'confirmed_fraud',
                                actionOnUser: 'suspend',
                                note: 'Confirmed abuse',
                              },
                            });
                            await load();
                            onMutated();
                            notify(true, 'Confirmed fraud & user suspended');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-red-600 text-white font-bold"
                        >
                          تأكيد وتعليق
                        </button>
                      </div>
                    ) : (
                      <span className="text-slate-400">تم الحسم</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Notifications Dispatcher
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const res = await apiRequest<{ recipientsCount: number }>('/admin/notifications/send', {
            method: 'POST',
            tokenKey: 'qf_v2_admin',
            body: {
              channel: 'in_app',
              category: notifCategory,
              ...(notifCountry.trim() ? { countryCode: notifCountry.trim().toUpperCase() } : {}),
              title: notifTitle,
              body: notifBody,
            },
          });
          setNotifTitle('');
          setNotifBody('');
          onMutated();
          notify(true, `تم إرسال الإشعار بنجاح إلى ${res.data.recipientsCount} مستخدم`);
        } catch (err) {
          notify(false, err instanceof Error ? err.message : 'Notification dispatch failed');
        }
      }}
      className="rounded-2xl bg-white border border-slate-200 p-6 max-w-2xl space-y-4"
    >
      <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
        <Bell className="w-4 h-4 text-[#1C4D8D]" />
        <span>{lang === 'ar' ? 'إرسال إشعار داخل التطبيق للمستخدمين' : 'Dispatch In-App Notifications'}</span>
      </h2>
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'الفئة' : 'Category'}</label>
          <select
            value={notifCategory}
            onChange={(e) => setNotifCategory(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          >
            <option value="announcement">إعلان عام (Announcement)</option>
            <option value="commerce">تحديثات المنتجات والطلبات</option>
            <option value="payout">تحديثات السحب والمدفوعات</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-bold mb-1">
            {lang === 'ar' ? 'تخصيص لدولة (اختياري — مثلاً TN أو SA)' : 'Target Country ISO-2 (optional)'}
          </label>
          <input
            type="text"
            maxLength={2}
            dir="ltr"
            placeholder="ALL"
            value={notifCountry}
            onChange={(e) => setNotifCountry(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono uppercase"
          />
        </div>
      </div>
      <div>
        <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'عنوان الإشعار' : 'Title'}</label>
        <input
          type="text"
          required
          value={notifTitle}
          onChange={(e) => setNotifTitle(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
        />
      </div>
      <div>
        <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'محتوى الرسالة' : 'Message'}</label>
        <textarea
          required
          rows={4}
          value={notifBody}
          onChange={(e) => setNotifBody(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
        />
      </div>
      <button
        type="submit"
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white text-xs font-bold"
      >
        <Send className="w-4 h-4" />
        <span>{lang === 'ar' ? 'إرسال الإشعار الآن' : 'Send Notification'}</span>
      </button>
    </form>
  );
}
