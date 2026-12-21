'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Banknote,
  BarChart3,
  Bell,
  Briefcase,
  CheckCircle2,
  Coins,
  Compass,
  CreditCard,
  FileSearch,
  GitBranch,
  Globe,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Package,
  Settings,
  Shield,
  ShieldAlert,
  ShoppingBag,
  Store,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import type { CountryDto, CurrencyDto, LanguageCode } from '@qashflow/shared';
import { apiRequest, newIdempotencyKey } from '@/lib/api';
import { AdminCommerceSections, type AdminCommerceTab } from '@/components/AdminCommerceSections';
import { AdminCpaMarketingSections, type AdminPhase3Tab } from '@/components/AdminCpaMarketingSections';
import { AdminRiskReferralSections, type AdminPhase4Tab } from '@/components/AdminRiskReferralSections';
import { AdminPayoutOpsSections, type AdminPhase5Tab } from '@/components/AdminPayoutOpsSections';

type AdminSection =
  | 'overview'
  | 'users'
  | 'countries'
  | 'currencies'
  | 'suppliers'
  | 'physical'
  | 'digital'
  | 'services'
  | 'orders'
  | 'cpa_networks'
  | 'cpa_offers'
  | 'cpa_conversions'
  | 'advertising'
  | 'pixels_seo'
  | 'referrals'
  | 'fraud'
  | 'notifications'
  | 'withdrawals'
  | 'payments'
  | 'support_ops'
  | 'wallets'
  | 'roles'
  | 'audit'
  | 'settings';

interface OverviewData {
  kpis: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    activeCountries: number;
    activeCurrencies: number;
    totalAvailableMinor: number;
    totalPendingMinor: number;
    totalOrders: number;
    pendingPayouts: number;
    openFraudFlags: number;
  };
  ledgerReconciliation: {
    balanced: boolean;
    totalDebitsMinor: number;
    totalCreditsMinor: number;
    ledgerEntriesCount: number;
    walletMismatches: number;
  };
}

interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  status: 'active' | 'suspended' | 'banned';
  countryCode: string;
  preferredCurrencyCode: string;
  availableMinor: number;
  pendingMinor: number;
  pointsBalance: number;
}

interface RoleRow {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  permissions: string[];
}

interface AuditRow {
  id: string;
  actorType: string;
  action: string;
  resourceType: string;
  resourceId: string;
  createdAt: string;
}

export function AdminDashboard() {
  const [lang, setLang] = useState<LanguageCode>('ar');
  const [section, setSection] = useState<AdminSection>('overview');
  const [bootstrapped, setBootstrapped] = useState<boolean | null>(null);
  const [authed, setAuthed] = useState(false);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [countries, setCountries] = useState<CountryDto[]>([]);
  const [currencies, setCurrencies] = useState<CurrencyDto[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});

  // Double-entry adjustment form
  const [adjUserId, setAdjUserId] = useState('');
  const [adjBucket, setAdjBucket] = useState<'AVAILABLE' | 'PENDING' | 'POINTS'>('AVAILABLE');
  const [adjDir, setAdjDir] = useState<'credit' | 'debit'>('credit');
  const [adjMinor, setAdjMinor] = useState('500');
  const [adjReason, setAdjReason] = useState('');

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  const notify = (ok: boolean, msg: string) => {
    setToast({ ok, msg });
    setTimeout(() => setToast(null), 4000);
  };

  const loadAll = useCallback(async () => {
    const token = localStorage.getItem('qf_v2_admin_access');
    if (!token) {
      setAuthed(false);
      return;
    }
    try {
      const [ov, us, cs, currs, rs, au, st] = await Promise.all([
        apiRequest<OverviewData>('/admin/overview', { tokenKey: 'qf_v2_admin' }),
        apiRequest<AdminUserRow[]>('/admin/users?limit=50', { tokenKey: 'qf_v2_admin' }),
        apiRequest<CountryDto[]>('/admin/countries', { tokenKey: 'qf_v2_admin' }),
        apiRequest<CurrencyDto[]>('/admin/currencies', { tokenKey: 'qf_v2_admin' }),
        apiRequest<RoleRow[]>('/admin/roles', { tokenKey: 'qf_v2_admin' }),
        apiRequest<AuditRow[]>('/admin/audit-logs?limit=40', { tokenKey: 'qf_v2_admin' }),
        apiRequest<Record<string, unknown>>('/admin/settings', { tokenKey: 'qf_v2_admin' }),
      ]);
      setOverview(ov.data);
      setUsers(us.data);
      if (!adjUserId && us.data[0]) setAdjUserId(us.data[0].id);
      setCountries(cs.data);
      setCurrencies(currs.data);
      setRoles(rs.data);
      setAudits(au.data);
      setSettings(st.data);
      setAuthed(true);
    } catch {
      setAuthed(false);
    }
  }, [adjUserId]);

  useEffect(() => {
    void apiRequest<{ bootstrapped: boolean }>('/auth/admin/status')
      .then((res) => setBootstrapped(res.data.bootstrapped))
      .catch(() => setBootstrapped(true));
    void loadAll();
  }, [loadAll]);

  async function handleAdminAuth(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    try {
      const path = bootstrapped === false ? '/auth/admin/bootstrap' : '/auth/admin/login';
      const res = await apiRequest<{ accessToken: string; refreshToken: string }>(path, {
        method: 'POST',
        body: { email, password },
      });
      localStorage.setItem('qf_v2_admin_access', res.data.accessToken);
      localStorage.setItem('qf_v2_admin_refresh', res.data.refreshToken);
      setBootstrapped(true);
      await loadAll();
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Admin login failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLedgerAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!adjUserId) return;
    try {
      await apiRequest(`/admin/wallets/${adjUserId}/adjust`, {
        method: 'POST',
        tokenKey: 'qf_v2_admin',
        idempotencyKey: newIdempotencyKey('admin_adj'),
        body: {
          bucket: adjBucket,
          direction: adjDir,
          amountMinor: Number(adjMinor),
          reason: adjReason,
        },
      });
      setAdjReason('');
      await loadAll();
      notify(true, lang === 'ar' ? 'تم قيد التسوية في الدفتر المزدوج وتوثيقها في سجل التدقيق' : 'Double-entry adjustment posted & audited');
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Adjustment failed');
    }
  }

  if (!authed) {
    return (
      <div className="min-h-screen bg-[#0F2854] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl bg-white p-8 shadow-2xl space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#0F2854] text-white flex items-center justify-center">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <div className="font-extrabold text-[#0F2854]">QashFlow V2 Admin</div>
                <div className="text-xs text-slate-500">Central Operations Console · RBAC</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
              className="px-2.5 py-1.5 rounded-lg bg-[#EBF7FC] text-[#1C4D8D] text-xs font-bold"
            >
              {lang.toUpperCase()}
            </button>
          </div>

          <h1 className="text-xl font-extrabold text-[#0F2854]">
            {bootstrapped === false
              ? lang === 'ar'
                ? 'تهيئة المدير العام الأول (Super Admin)'
                : 'Bootstrap Primary Super Admin'
              : lang === 'ar'
                ? 'تسجيل دخول لوحة التحكم المركزية'
                : 'Central Admin Sign In'}
          </h1>

          {toast && (
            <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-2.5 text-xs font-bold">
              {toast.msg}
            </div>
          )}

          <form onSubmit={handleAdminAuth} className="space-y-4">
            <input
              type="email"
              required
              dir="ltr"
              placeholder="admin@qashflow.app"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
            />
            <input
              type="password"
              required
              minLength={10}
              dir="ltr"
              placeholder="Password (10+ chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-3 rounded-xl bg-[#1C4D8D] hover:bg-[#163E73] text-white font-bold text-sm"
            >
              {authBusy ? '...' : bootstrapped === false ? 'إنشاء Super Admin' : 'دخول الإدارة'}
            </button>
          </form>

          <Link href="/" className="block text-center text-xs font-semibold text-slate-500 hover:text-[#0F2854]">
            ← العودة لتطبيق المستخدمين
          </Link>
        </div>
      </div>
    );
  }

  const tabs: Array<{ key: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'overview', label: lang === 'ar' ? 'النظرة العامة' : 'Overview', icon: LayoutDashboard },
    { key: 'users', label: lang === 'ar' ? 'المستخدمون' : 'Users', icon: Users },
    { key: 'suppliers', label: lang === 'ar' ? 'الموردون (Suppliers)' : 'Suppliers', icon: Store },
    { key: 'physical', label: lang === 'ar' ? 'المنتجات الملموسة' : 'Physical Products', icon: ShoppingBag },
    { key: 'digital', label: lang === 'ar' ? 'المنتجات الرقمية' : 'Digital Products', icon: Package },
    { key: 'services', label: lang === 'ar' ? 'الخدمات الرقمية' : 'Digital Services', icon: Briefcase },
    { key: 'orders', label: lang === 'ar' ? 'الطلبات والعمولات' : 'Orders & Commissions', icon: Truck },
    { key: 'cpa_networks', label: lang === 'ar' ? 'شبكات CPA' : 'CPA Networks', icon: Compass },
    { key: 'cpa_offers', label: lang === 'ar' ? 'عروض CPA' : 'CPA Offers', icon: Compass },
    { key: 'cpa_conversions', label: lang === 'ar' ? 'تحويلات CPA' : 'CPA Conversions', icon: CheckCircle2 },
    { key: 'advertising', label: lang === 'ar' ? 'إدارة الإعلانات' : 'Advertising', icon: Megaphone },
    { key: 'pixels_seo', label: lang === 'ar' ? 'البكسل و SEO' : 'Pixels & SEO', icon: BarChart3 },
    { key: 'referrals', label: lang === 'ar' ? 'الإحالات والعمولات (3L)' : 'Referrals (3L)', icon: GitBranch },
    { key: 'fraud', label: lang === 'ar' ? 'مكافحة الاحتيال' : 'Anti-Fraud & Risk', icon: ShieldAlert },
    { key: 'withdrawals', label: lang === 'ar' ? 'طلبات السحب' : 'Withdrawals', icon: Banknote },
    { key: 'payments', label: lang === 'ar' ? 'وسائل الدفع' : 'Payment Providers', icon: CreditCard },
    { key: 'notifications', label: lang === 'ar' ? 'الإشعارات' : 'Notifications', icon: Bell },
    { key: 'support_ops', label: lang === 'ar' ? 'الدعم والبريد والترجمة' : 'Support / Email / i18n', icon: HelpCircle },
    { key: 'countries', label: lang === 'ar' ? 'الدول' : 'Countries', icon: Globe },
    { key: 'currencies', label: lang === 'ar' ? 'العملات وأسعار الصرف' : 'Currencies', icon: Coins },
    { key: 'wallets', label: lang === 'ar' ? 'المحافظ والدفتر المزدوج' : 'Wallets & Ledger', icon: Wallet },
    { key: 'roles', label: lang === 'ar' ? 'الأدوار والصلاحيات (RBAC)' : 'Admin RBAC', icon: Shield },
    { key: 'audit', label: lang === 'ar' ? 'سجل التدقيق (Audit Logs)' : 'Audit Logs', icon: FileSearch },
    { key: 'settings', label: lang === 'ar' ? 'إعدادات النظام' : 'System Settings', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      <aside className="hidden md:flex w-64 shrink-0 bg-[#0F2854] text-white flex-col justify-between p-4 sticky top-0 h-screen overflow-y-auto">
        <div>
          <div className="px-3 py-3 mb-4 border-b border-white/10">
            <div className="font-extrabold text-base">QashFlow V2 Admin</div>
            <div className="text-[11px] text-[#BDE8F5]">Phase 5 Full Operations Console</div>
          </div>
          <nav className="space-y-1">
            {tabs.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSection(item.key)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold ${
                    section === item.key ? 'bg-[#1C4D8D] text-white' : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
        <button
          type="button"
          onClick={() => {
            localStorage.removeItem('qf_v2_admin_access');
            localStorage.removeItem('qf_v2_admin_refresh');
            setAuthed(false);
          }}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold"
        >
          <LogOut className="w-4 h-4" />
          <span>{lang === 'ar' ? 'تسجيل الخروج' : 'Sign Out'}</span>
        </button>
      </aside>

      <main className="flex-1 p-5 sm:p-8 max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-extrabold text-[#0F2854]">
            {tabs.find((x) => x.key === section)?.label}
          </h1>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
              className="px-3 py-1.5 rounded-xl bg-[#1C4D8D] text-white text-xs font-bold"
            >
              {lang.toUpperCase()}
            </button>
            <Link
              href="/"
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-[#0F2854]"
            >
              User App
            </Link>
          </div>
        </div>

        {toast && (
          <div
            className={`rounded-xl px-4 py-3 text-xs font-bold ${
              toast.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            {toast.msg}
          </div>
        )}

        {section === 'overview' && overview && (
          <div className="space-y-5">
            {/* Live Double-Entry Reconciliation Health Banner */}
            <div
              className={`rounded-2xl p-5 border flex flex-wrap items-center justify-between gap-4 ${
                overview.ledgerReconciliation.balanced
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-6 h-6 shrink-0" />
                <div>
                  <div className="font-extrabold text-sm">
                    {overview.ledgerReconciliation.balanced
                      ? 'توازن الدفتر المحاسبي المزدوج سليم 100% (SUM Debits == SUM Credits)'
                      : 'تحذير: خلل في توازن الدفتر المحاسبي!'}
                  </div>
                  <div className="text-xs opacity-80 font-mono mt-0.5" dir="ltr">
                    Debits: {overview.ledgerReconciliation.totalDebitsMinor} | Credits:{' '}
                    {overview.ledgerReconciliation.totalCreditsMinor} | Entries:{' '}
                    {overview.ledgerReconciliation.ledgerEntriesCount} | Mismatches:{' '}
                    {overview.ledgerReconciliation.walletMismatches}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: 'إجمالي المستخدمين', val: overview.kpis.totalUsers },
                { label: 'الدول النشطة', val: overview.kpis.activeCountries },
                { label: 'الرصيد المتاح (USD)', val: `$${(overview.kpis.totalAvailableMinor / 100).toFixed(2)}` },
                { label: 'الرصيد المعلق (USD)', val: `$${(overview.kpis.totalPendingMinor / 100).toFixed(2)}` },
              ].map((k) => (
                <div key={k.label} className="rounded-2xl bg-white border border-slate-200 p-5">
                  <div className="text-xs text-slate-500 font-semibold">{k.label}</div>
                  <div className="text-2xl font-extrabold text-[#0F2854] mt-2 tabular-nums">{k.val}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {(['suppliers', 'physical', 'digital', 'services', 'orders'] as string[]).includes(section) && (
          <AdminCommerceSections
            section={section as AdminCommerceTab}
            lang={lang}
            notify={notify}
            onMutated={() => void loadAll()}
          />
        )}

        {(['cpa_networks', 'cpa_offers', 'cpa_conversions', 'advertising', 'pixels_seo'] as string[]).includes(section) && (
          <AdminCpaMarketingSections
            section={section as AdminPhase3Tab}
            lang={lang}
            notify={notify}
            onMutated={() => void loadAll()}
          />
        )}

        {(['referrals', 'fraud', 'notifications'] as string[]).includes(section) && (
          <AdminRiskReferralSections
            section={section as AdminPhase4Tab}
            lang={lang}
            notify={notify}
            onMutated={() => void loadAll()}
          />
        )}

        {(['withdrawals', 'payments', 'support_ops'] as string[]).includes(section) && (
          <AdminPayoutOpsSections
            section={section as AdminPhase5Tab}
            lang={lang}
            notify={notify}
            onMutated={() => void loadAll()}
          />
        )}

        {section === 'users' && (
          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="p-3 text-start">المستخدم</th>
                  <th className="p-3 text-start">البلد</th>
                  <th className="p-3 text-start">المتاح (USD)</th>
                  <th className="p-3 text-start">المعلق (USD)</th>
                  <th className="p-3 text-start">الحالة</th>
                  <th className="p-3 text-end">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="p-3">
                      <div className="font-bold">{u.fullName}</div>
                      <div className="text-xs text-slate-500 font-mono" dir="ltr">{u.email}</div>
                    </td>
                    <td className="p-3 font-bold">{u.countryCode} · {u.preferredCurrencyCode}</td>
                    <td className="p-3 font-mono tabular-nums">${(u.availableMinor / 100).toFixed(2)}</td>
                    <td className="p-3 font-mono tabular-nums">${(u.pendingMinor / 100).toFixed(2)}</td>
                    <td className="p-3">
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${u.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                        {u.status}
                      </span>
                    </td>
                    <td className="p-3 text-end">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/users/${u.id}/status`, {
                            method: 'PATCH',
                            tokenKey: 'qf_v2_admin',
                            body: { status: u.status === 'active' ? 'suspended' : 'active' },
                          });
                          await loadAll();
                        }}
                        className="px-3 py-1 rounded-lg border border-slate-200 text-xs font-bold hover:bg-slate-50"
                      >
                        {u.status === 'active' ? 'تعليق' : 'تفعيل'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'countries' && (
          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="p-3 text-start">الدولة</th>
                  <th className="p-3 text-start">العملة</th>
                  <th className="p-3 text-start">COD</th>
                  <th className="p-3 text-start">CPA</th>
                  <th className="p-3 text-start">Crypto</th>
                  <th className="p-3 text-start">الحد الأدنى للسحب (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {countries.map((c) => (
                  <tr key={c.code}>
                    <td className="p-3 font-bold">{c.nameAr} ({c.code})</td>
                    <td className="p-3 font-mono">{c.defaultCurrencyCode}</td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/countries/${c.code}`, {
                            method: 'PATCH',
                            tokenKey: 'qf_v2_admin',
                            body: { codEnabled: !c.codEnabled },
                          });
                          await loadAll();
                        }}
                        className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${c.codEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
                      >
                        {c.codEnabled ? 'مفعّل' : 'معطّل'}
                      </button>
                    </td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/countries/${c.code}`, {
                            method: 'PATCH',
                            tokenKey: 'qf_v2_admin',
                            body: { cpaEnabled: !c.cpaEnabled },
                          });
                          await loadAll();
                        }}
                        className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${c.cpaEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
                      >
                        {c.cpaEnabled ? 'مفعّل' : 'معطّل'}
                      </button>
                    </td>
                    <td className="p-3 text-xs font-bold text-slate-500">
                      {c.cryptoPayoutAllowed ? 'مصرّح' : 'محظور'}
                    </td>
                    <td className="p-3 font-mono tabular-nums">${(c.minWithdrawalMinor / 100).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'currencies' && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {currencies.map((c) => (
              <div key={c.code} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-[#0F2854]">{c.code} — {c.nameAr}</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-[#EBF7FC] text-[#1C4D8D] font-bold">
                    {c.decimalPlaces} dec
                  </span>
                </div>
                <div className="text-xs text-slate-500 font-mono" dir="ltr">
                  1 USD = {c.ratePerUsd} {c.code}
                </div>
              </div>
            ))}
          </div>
        )}

        {section === 'wallets' && (
          <form onSubmit={handleLedgerAdjust} className="rounded-2xl bg-white border border-slate-200 p-6 max-w-xl space-y-4">
            <h2 className="font-extrabold text-base text-[#0F2854]">
              قيد تسوية محاسبي مزدوج (Double-Entry Admin Adjustment)
            </h2>
            <div>
              <label className="block text-xs font-bold mb-1">المستخدم</label>
              <select
                value={adjUserId}
                onChange={(e) => setAdjUserId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.email})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <select
                value={adjBucket}
                onChange={(e) => setAdjBucket(e.target.value as 'AVAILABLE' | 'PENDING' | 'POINTS')}
                className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
              >
                <option value="AVAILABLE">Available</option>
                <option value="PENDING">Pending</option>
                <option value="POINTS">Points</option>
              </select>
              <select
                value={adjDir}
                onChange={(e) => setAdjDir(e.target.value as 'credit' | 'debit')}
                className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
              >
                <option value="credit">Credit (+)</option>
                <option value="debit">Debit (-)</option>
              </select>
              <input
                type="number"
                min={1}
                value={adjMinor}
                onChange={(e) => setAdjMinor(e.target.value)}
                placeholder="Cents / Points"
                className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-mono"
              />
            </div>
            <input
              type="text"
              required
              minLength={3}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="سبب التسوية المحاسبية (إلزامي لسجل التدقيق)"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              className="px-6 py-2.5 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white font-bold text-sm"
            >
              تسجيل القيد المتوازن
            </button>
          </form>
        )}

        {section === 'roles' && (
          <div className="grid sm:grid-cols-2 gap-4">
            {roles.map((r) => (
              <div key={r.id} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="font-extrabold text-[#0F2854]">{r.nameAr} ({r.nameEn})</div>
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100">{r.code}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {r.permissions.map((p) => (
                    <span key={p} className="px-2 py-0.5 rounded bg-[#EBF7FC] text-[#1C4D8D] font-mono text-[11px]">
                      {p}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {section === 'audit' && (
          <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="p-3 text-start">الوقت</th>
                  <th className="p-3 text-start">الإجراء</th>
                  <th className="p-3 text-start">المورد</th>
                  <th className="p-3 text-start">المعرّف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {audits.map((a) => (
                  <tr key={a.id}>
                    <td className="p-3 font-mono">{new Date(a.createdAt).toLocaleString()}</td>
                    <td className="p-3 font-mono font-bold text-[#1C4D8D]">{a.action}</td>
                    <td className="p-3 font-mono">{a.resourceType}</td>
                    <td className="p-3 font-mono">{a.resourceId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'settings' && (
          <div className="rounded-2xl bg-white border border-slate-200 p-5">
            <pre className="text-xs font-mono bg-slate-50 p-4 rounded-xl overflow-x-auto" dir="ltr">
              {JSON.stringify(settings, null, 2)}
            </pre>
          </div>
        )}
      </main>
    </div>
  );
}
