'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Copy, GitBranch, ShieldCheck, Users } from 'lucide-react';
import type { CurrencyDto, LanguageCode } from '@qashflow/shared';
import { convertUsdMinorToDisplay } from '@qashflow/shared';
import { apiRequest } from '@/lib/api';

interface ReferralSummary {
  referralCode: string;
  invitePath: string;
  policy: {
    level1Pct: number;
    level2Pct: number;
    level3Pct: number;
    disclosureAr: string;
    disclosureEn: string;
  };
  totals: {
    totalMembers: number;
    totalActiveSellers: number;
    totalPendingFormatted: string;
    totalAvailableFormatted: string;
  };
  levels: Array<{
    level: number;
    ratePct: number;
    membersCount: number;
    activeSellersCount: number;
    pendingFormatted: string;
    availableFormatted: string;
  }>;
}

interface TreeNode {
  userId: string;
  level: number;
  displayName: string;
  countryCode: string;
  status: string;
  directSponsorName: string | null;
  verifiedSalesCount: number;
  earnedForMeMinor: number;
  joinedAt: string;
}

interface ReferralCommRow {
  id: string;
  level: number;
  sourceEventType: string;
  sourceMemberName: string;
  eligibleMarginMinor: number;
  commissionRatePct: number;
  amountMinor: number;
  status: string;
  createdAt: string;
}

export function UserTeamSection(props: {
  lang: LanguageCode;
  currency: CurrencyDto;
  notify: (ok: boolean, msg: string) => void;
}) {
  const { lang, currency, notify } = props;
  const [summary, setSummary] = useState<ReferralSummary | null>(null);
  const [tree, setTree] = useState<{ level1: TreeNode[]; level2: TreeNode[]; level3: TreeNode[] }>({
    level1: [],
    level2: [],
    level3: [],
  });
  const [commissions, setCommissions] = useState<ReferralCommRow[]>([]);
  const [activeLevel, setActiveLevel] = useState<1 | 2 | 3>(1);

  const fmt = (minor: number) => convertUsdMinorToDisplay(minor, currency, lang).formatted;

  const load = useCallback(async () => {
    try {
      const [s, t, c] = await Promise.all([
        apiRequest<ReferralSummary>('/referrals/summary', { tokenKey: 'qf_v2_user' }),
        apiRequest<{ level1: TreeNode[]; level2: TreeNode[]; level3: TreeNode[] }>('/referrals/tree', {
          tokenKey: 'qf_v2_user',
        }),
        apiRequest<ReferralCommRow[]>('/referrals/commissions', { tokenKey: 'qf_v2_user' }),
      ]);
      setSummary(s.data);
      setTree(t.data);
      setCommissions(c.data);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load team analytics');
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!summary) {
    return <div className="p-6 text-sm text-slate-500">Loading team network...</div>;
  }

  const activeNodes = activeLevel === 1 ? tree.level1 : activeLevel === 2 ? tree.level2 : tree.level3;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0F2854]">
            {lang === 'ar' ? 'فريقي وشبكة الإحالات (3 مستويات)' : 'My Team — 3-Level Sales Affiliate Network'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'ar' ? summary.policy.disclosureAr : summary.policy.disclosureEn}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const full = `${window.location.origin}${summary.invitePath}`;
            navigator.clipboard?.writeText(full).catch(() => {});
            notify(true, lang === 'ar' ? `تم نسخ رابط الدعوة: ${full}` : `Invite link copied: ${full}`);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white text-xs font-bold"
        >
          <Copy className="w-4 h-4" />
          <span>{lang === 'ar' ? 'نسخ رابط الدعوة:' : 'Copy Invite Link:'}</span>
          <span className="font-mono text-[#BDE8F5]">{summary.referralCode}</span>
        </button>
      </div>

      {/* Compliance Guarantee Banner */}
      <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-900 flex items-center gap-2 font-bold">
        <ShieldCheck className="w-5 h-5 shrink-0 text-emerald-700" />
        <span>
          {lang === 'ar'
            ? `نسب عمولة المبيعات المؤهلة الحالية: المستوى 1 (${summary.policy.level1Pct}%) · المستوى 2 (${summary.policy.level2Pct}%) · المستوى 3 (${summary.policy.level3Pct}%) — صفر عمولات على التسجيل أو الإيداع.`
            : `Verified-Sales Rates: L1 (${summary.policy.level1Pct}%) · L2 (${summary.policy.level2Pct}%) · L3 (${summary.policy.level3Pct}%) — Zero signup or deposit commissions.`}
        </span>
      </div>

      {/* 3-Level Cards */}
      <div className="grid md:grid-cols-3 gap-4">
        {summary.levels.map((lvl) => (
          <div
            key={lvl.level}
            onClick={() => setActiveLevel(lvl.level as 1 | 2 | 3)}
            className={`cursor-pointer rounded-2xl p-5 border transition-all ${
              activeLevel === lvl.level
                ? 'bg-[#0F2854] text-white border-[#0F2854] shadow-lg'
                : 'bg-white text-[#0F2854] border-slate-200 hover:border-[#1C4D8D]'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold">
                {lang === 'ar' ? `المستوى ${lvl.level}` : `Level ${lvl.level}`}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-bold ${
                  activeLevel === lvl.level ? 'bg-white/15 text-[#BDE8F5]' : 'bg-[#EBF7FC] text-[#1C4D8D]'
                }`}
              >
                {lvl.ratePct}%
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <div>
                <div className="text-2xl font-extrabold tabular-nums">{lvl.membersCount}</div>
                <div className={`text-[11px] ${activeLevel === lvl.level ? 'text-[#BDE8F5]' : 'text-slate-500'}`}>
                  {lang === 'ar' ? `مسوّق نشط: ${lvl.activeSellersCount}` : `Active Sellers: ${lvl.activeSellersCount}`}
                </div>
              </div>
              <div className="text-end tabular-nums">
                <div className="text-sm font-extrabold">{lvl.availableFormatted}</div>
                <div className={`text-[11px] ${activeLevel === lvl.level ? 'text-amber-300' : 'text-amber-700'}`}>
                  {lang === 'ar' ? 'معلّق:' : 'Pending:'} {lvl.pendingFormatted}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Interactive 3-Level Tree */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#1C4D8D]" />
            <span>
              {lang === 'ar' ? `أعضاء المستوى ${activeLevel} في شجرة الإحالة` : `Level ${activeLevel} Referral Tree`}
            </span>
          </h2>
          <div className="flex gap-1.5">
            {([1, 2, 3] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => setActiveLevel(l)}
                className={`px-3 py-1 rounded-lg text-xs font-bold ${
                  activeLevel === l ? 'bg-[#1C4D8D] text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                L{l}
              </button>
            ))}
          </div>
        </div>

        {activeNodes.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
            <Users className="w-6 h-6 text-slate-300" />
            <span>
              {lang === 'ar'
                ? `لا يوجد أعضاء مسجلون في المستوى ${activeLevel} بعد.`
                : `No members in Level ${activeLevel} yet.`}
            </span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 text-start">{lang === 'ar' ? 'العضو' : 'Member'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الداعي المباشر' : 'Sponsor'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الدولة' : 'Country'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'مبيعات مؤهلة' : 'Verified Sales'}</th>
                  <th className="py-2 text-end">{lang === 'ar' ? 'أرباحك منه' : 'Your Earned'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeNodes.map((n) => (
                  <tr key={n.userId}>
                    <td className="py-2.5 font-bold text-[#0F2854]">{n.displayName}</td>
                    <td className="py-2.5 text-slate-500">{n.directSponsorName || '—'}</td>
                    <td className="py-2.5 font-mono">{n.countryCode}</td>
                    <td className="py-2.5 tabular-nums font-bold">{n.verifiedSalesCount}</td>
                    <td className="py-2.5 text-end font-extrabold text-emerald-700 tabular-nums">
                      {fmt(n.earnedForMeMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Referral Commissions History */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
        <h2 className="font-extrabold text-base text-[#0F2854]">
          {lang === 'ar' ? 'سجل عمولات الإحالة من المبيعات المؤهلة' : 'Sales Referral Commission History'}
        </h2>
        {commissions.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            {lang === 'ar'
              ? 'ستظهر عمولات الإحالة هنا تلقائياً فور تسليم طلبات فريقك أو اعتماد تحويلاتهم.'
              : 'Referral commissions appear automatically when team sales are delivered or conversions are approved.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 text-start">{lang === 'ar' ? 'المستوى' : 'Level'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'العضو والمصدر' : 'Member & Event'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'النسبة' : 'Rate'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                  <th className="py-2 text-end">{lang === 'ar' ? 'العمولة' : 'Amount'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {commissions.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 font-mono font-bold text-[#1C4D8D]">L{c.level}</td>
                    <td className="py-2.5">
                      <span className="font-bold text-[#0F2854]">{c.sourceMemberName}</span>{' '}
                      <span className="text-slate-500">({c.sourceEventType})</span>
                    </td>
                    <td className="py-2.5 font-mono">{c.commissionRatePct}%</td>
                    <td className="py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold ${
                          c.status === 'available'
                            ? 'bg-emerald-50 text-emerald-700'
                            : c.status === 'reversed'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-2.5 text-end font-extrabold tabular-nums">{fmt(c.amountMinor)}</td>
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
