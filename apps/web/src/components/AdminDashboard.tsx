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
  recentAuditLogs?: Array<{ id: string; actorType: string; action: string; resourceType: string; resourceId: string; createdAt: string }>;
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

function AdminMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className={className}>
      <rect width="40" height="40" rx="11" fill="rgba(255,255,255,0.1)" />
      <circle cx="19" cy="19" r="9.5" fill="none" stroke="#FFB020" strokeWidth="4" />
      <path d="M24.5 24.5 L31 31" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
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
    const isBootstrap = bootstrapped === false;
    return (
      <div className="on-ink min-h-screen bg-ink flex items-center justify-center p-4 relative overflow-hidden">
        <div className="relative w-full max-w-sm">
          <div className="flex items-center justify-between mb-6 text-white">
            <div className="flex items-center gap-2.5">
              <AdminMark className="w-9 h-9" />
              <div>
                <div className="font-semibold leading-tight" dir="ltr">QashFlow</div>
                <div className="text-xs text-white/60">{lang === 'ar' ? 'لوحة التشغيل' : 'Operations console'}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
              className="px-2.5 py-1.5 rounded-lg border border-white/20 text-white/80 text-xs hover:bg-white/10"
            >
              {lang === 'ar' ? 'English' : 'العربية'}
            </button>
          </div>

          <div className="rounded-2xl bg-white p-7 space-y-5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.5)]">
            <div>
              <h1 className="text-xl font-semibold text-ink">
                {isBootstrap
                  ? lang === 'ar'
                    ? 'إنشاء حساب المدير العام'
                    : 'Create the super admin account'
                  : lang === 'ar'
                    ? 'دخول فريق الإدارة'
                    : 'Admin sign in'}
              </h1>
              {isBootstrap && (
                <p className="text-sm text-slate-500 mt-1">
                  {lang === 'ar'
                    ? 'لا يوجد مدير بعد. أول حساب يُنشأ هنا يحصل على كل الصلاحيات.'
                    : 'No admin exists yet. The first account created here gets full access.'}
                </p>
              )}
            </div>

            {toast && (
              <div role="alert" className="rounded-lg bg-coral-soft text-coral px-4 py-2.5 text-sm">
                {toast.msg}
              </div>
            )}

            <form onSubmit={handleAdminAuth} className="space-y-4">
              <div>
                <label htmlFor="adm-email" className="block text-sm font-medium text-ink mb-1.5">
                  {lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}
                </label>
                <input
                  id="adm-email"
                  type="email"
                  required
                  dir="ltr"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label htmlFor="adm-pass" className="block text-sm font-medium text-ink mb-1.5">
                  {lang === 'ar' ? 'كلمة المرور (10 أحرف على الأقل)' : 'Password (10+ characters)'}
                </label>
                <input
                  id="adm-pass"
                  type="password"
                  required
                  minLength={10}
                  dir="ltr"
                  autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-3 rounded-lg bg-ink hover:bg-ink-soft text-white font-semibold text-sm disabled:opacity-60"
              >
                {authBusy
                  ? '…'
                  : isBootstrap
                    ? lang === 'ar'
                      ? 'إنشاء الحساب'
                      : 'Create account'
                    : lang === 'ar'
                      ? 'دخول'
                      : 'Sign in'}
              </button>
            </form>
          </div>

          <Link href="/" className="block text-center mt-5 text-sm text-white/60 hover:text-white">
            {lang === 'ar' ? 'الذهاب إلى تطبيق المستخدمين' : 'Go to the user app'}
          </Link>
        </div>
      </div>
    );
  }

  const L = (ar: string, en: string) => (lang === 'ar' ? ar : en);
  const tabs: Array<{ key: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: 'overview', label: L('النظرة العامة', 'Overview'), icon: LayoutDashboard },
    { key: 'users', label: L('المستخدمون', 'Users'), icon: Users },
    { key: 'suppliers', label: L('الموردون', 'Suppliers'), icon: Store },
    { key: 'physical', label: L('المنتجات الملموسة', 'Physical products'), icon: ShoppingBag },
    { key: 'digital', label: L('المنتجات الرقمية', 'Digital products'), icon: Package },
    { key: 'services', label: L('الخدمات الرقمية', 'Digital services'), icon: Briefcase },
    { key: 'orders', label: L('الطلبات والعمولات', 'Orders & commissions'), icon: Truck },
    { key: 'cpa_networks', label: L('شبكات CPA', 'CPA networks'), icon: Compass },
    { key: 'cpa_offers', label: L('عروض CPA', 'CPA offers'), icon: Compass },
    { key: 'cpa_conversions', label: L('تحويلات CPA', 'CPA conversions'), icon: CheckCircle2 },
    { key: 'advertising', label: L('الإعلانات', 'Advertising'), icon: Megaphone },
    { key: 'pixels_seo', label: L('البكسل و SEO', 'Pixels & SEO'), icon: BarChart3 },
    { key: 'referrals', label: L('الإحالات', 'Referrals'), icon: GitBranch },
    { key: 'fraud', label: L('مكافحة الاحتيال', 'Fraud & risk'), icon: ShieldAlert },
    { key: 'withdrawals', label: L('طلبات السحب', 'Withdrawals'), icon: Banknote },
    { key: 'payments', label: L('وسائل الدفع', 'Payment providers'), icon: CreditCard },
    { key: 'wallets', label: L('المحافظ والدفتر', 'Wallets & ledger'), icon: Wallet },
    { key: 'notifications', label: L('الإشعارات', 'Notifications'), icon: Bell },
    { key: 'support_ops', label: L('الدعم والبريد والترجمة', 'Support, email & i18n'), icon: HelpCircle },
    { key: 'countries', label: L('الدول', 'Countries'), icon: Globe },
    { key: 'currencies', label: L('العملات وأسعار الصرف', 'Currencies & rates'), icon: Coins },
    { key: 'roles', label: L('الأدوار والصلاحيات', 'Roles & permissions'), icon: Shield },
    { key: 'audit', label: L('سجل التدقيق', 'Audit log'), icon: FileSearch },
    { key: 'settings', label: L('إعدادات النظام', 'System settings'), icon: Settings },
  ];
  const tabByKey = new Map(tabs.map((x) => [x.key, x]));
  const tabGroups: Array<{ label: string | null; keys: AdminSection[] }> = [
    { label: null, keys: ['overview', 'users'] },
    { label: L('التجارة', 'Commerce'), keys: ['suppliers', 'physical', 'digital', 'services', 'orders'] },
    { label: L('المهام والتسويق', 'Tasks & marketing'), keys: ['cpa_networks', 'cpa_offers', 'cpa_conversions', 'advertising', 'pixels_seo', 'referrals'] },
    { label: L('الأموال والمخاطر', 'Money & risk'), keys: ['withdrawals', 'payments', 'wallets', 'fraud'] },
    { label: L('المنصة', 'Platform'), keys: ['notifications', 'support_ops', 'countries', 'currencies', 'roles', 'audit', 'settings'] },
  ];
  const badges: Partial<Record<AdminSection, number>> = overview
    ? { withdrawals: overview.kpis.pendingPayouts, fraud: overview.kpis.openFraudFlags }
    : {};

  return (
    <div className="min-h-screen bg-paper flex">
      <aside className="on-ink hidden md:flex w-64 shrink-0 bg-ink text-white flex-col justify-between sticky top-0 h-screen overflow-y-auto">
        <div className="p-4">
          <div className="flex items-center gap-2.5 px-2 pt-1 pb-5">
            <AdminMark className="w-9 h-9" />
            <div>
              <div className="font-semibold leading-tight" dir="ltr">QashFlow</div>
              <div className="text-xs text-white/55">{L('لوحة التشغيل', 'Operations console')}</div>
            </div>
          </div>
          <nav className="space-y-4" aria-label="Admin">
            {tabGroups.map((g) => (
              <div key={g.label || 'root'}>
                {g.label && <div className="px-3 pb-1 text-xs text-mint-line/60">{g.label}</div>}
                <div className="space-y-0.5">
                  {g.keys.map((k) => {
                    const item = tabByKey.get(k);
                    if (!item) return null;
                    const Icon = item.icon;
                    const active = section === item.key;
                    const badge = badges[item.key];
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setSection(item.key)}
                        aria-current={active ? 'page' : undefined}
                        className={`relative w-full flex items-center gap-2.5 px-3 py-[7px] rounded-lg text-sm transition-colors ${
                          active ? 'bg-white/10 text-white font-semibold' : 'text-white/70 hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        {active && <span aria-hidden="true" className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-saffron" />}
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-saffron' : ''}`} />
                        <span className="flex-1 text-start">{item.label}</span>
                        {!!badge && badge > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 grid place-items-center rounded-full bg-saffron text-ink text-[11px] font-bold tabular-nums">
                            {badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>
        <div className="p-4 border-t border-white/10">
          <button
            type="button"
            onClick={() => {
              localStorage.removeItem('qf_v2_admin_access');
              localStorage.removeItem('qf_v2_admin_refresh');
              setAuthed(false);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-white/80 hover:bg-white/10 hover:text-white"
          >
            <LogOut className="w-4 h-4" />
            <span>{L('تسجيل الخروج', 'Sign out')}</span>
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 p-5 sm:p-8 max-w-6xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold text-ink">{tabByKey.get(section)?.label}</h1>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label={L('القسم', 'Section')}
              value={section}
              onChange={(e) => setSection(e.target.value as AdminSection)}
              className="md:hidden rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            >
              {tabs.map((x) => (
                <option key={x.key} value={x.key}>
                  {x.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-ink text-sm hover:border-teal"
            >
              {lang === 'ar' ? 'English' : 'العربية'}
            </button>
            <Link href="/" className="whitespace-nowrap px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm text-ink hover:border-teal">
              {L('تطبيق المستخدمين', 'User app')}
            </Link>
          </div>
        </div>

        {toast && (
          <div
            role="status"
            className={`rounded-lg px-4 py-3 text-sm border ${
              toast.ok ? 'bg-mint text-ink border-mint-line' : 'bg-coral-soft text-coral border-coral/30'
            }`}
          >
            {toast.msg}
          </div>
        )}

        {section === 'overview' && overview && (
          <div className="space-y-6">
            {/* Needs attention: the queues an operator acts on */}
            <section aria-label={L('يحتاج إلى متابعة', 'Needs attention')} className="grid sm:grid-cols-3 gap-4">
              {[
                {
                  key: 'withdrawals' as AdminSection,
                  n: overview.kpis.pendingPayouts,
                  label: L('طلبات سحب بانتظار المراجعة', 'Withdrawals awaiting review'),
                  empty: L('لا طلبات سحب معلّقة', 'No pending withdrawals'),
                  icon: Banknote,
                },
                {
                  key: 'fraud' as AdminSection,
                  n: overview.kpis.openFraudFlags,
                  label: L('تنبيهات احتيال مفتوحة', 'Open fraud flags'),
                  empty: L('لا تنبيهات مفتوحة', 'No open flags'),
                  icon: ShieldAlert,
                },
                {
                  key: 'users' as AdminSection,
                  n: overview.kpis.suspendedUsers,
                  label: L('حسابات موقوفة', 'Suspended accounts'),
                  empty: L('لا حسابات موقوفة', 'No suspended accounts'),
                  icon: Users,
                },
              ].map((q) => {
                const Icon = q.icon;
                const hot = q.n > 0;
                return (
                  <button
                    key={q.key}
                    type="button"
                    onClick={() => setSection(q.key)}
                    className={`text-start rounded-2xl p-5 border transition-colors ${
                      hot ? 'bg-saffron-soft/60 border-saffron/50 hover:border-saffron' : 'bg-white border-slate-200 hover:border-teal'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <Icon className={`w-5 h-5 ${hot ? 'text-saffron-deep' : 'text-slate-400'}`} />
                      <span className={`type-expanded text-3xl font-semibold ${hot ? 'text-ink' : 'text-slate-300'}`}>{q.n}</span>
                    </div>
                    <div className={`mt-3 text-sm ${hot ? 'text-ink font-medium' : 'text-slate-500'}`}>{hot ? q.label : q.empty}</div>
                  </button>
                );
              })}
            </section>

            {/* Money the platform owes users, with the same flow motif as the user app */}
            <section className="on-ink rounded-2xl bg-ink text-white p-6 sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-6">
                <div>
                  <div className="text-sm text-mint-line/80">{L('أرصدة المستخدمين الإجمالية', 'Total user balances')}</div>
                  <div className="type-expanded text-4xl font-semibold mt-2 tabular-nums" dir="ltr">
                    ${((overview.kpis.totalAvailableMinor + overview.kpis.totalPendingMinor) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
                <div
                  className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs ${
                    overview.ledgerReconciliation.balanced ? 'bg-mint-bright/15 text-mint-line' : 'bg-coral text-white'
                  }`}
                  title={`Debits ${overview.ledgerReconciliation.totalDebitsMinor} / Credits ${overview.ledgerReconciliation.totalCreditsMinor} / ${overview.ledgerReconciliation.ledgerEntriesCount} entries`}
                >
                  {overview.ledgerReconciliation.balanced ? <CheckCircle2 className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                  {overview.ledgerReconciliation.balanced
                    ? L('الدفتر متوازن', 'Ledger balanced')
                    : L(`الدفتر غير متوازن: ${overview.ledgerReconciliation.walletMismatches} فروقات`, `Ledger out of balance: ${overview.ledgerReconciliation.walletMismatches} mismatches`)}
                </div>
              </div>
              {(() => {
                const total = Math.max(1, overview.kpis.totalAvailableMinor + overview.kpis.totalPendingMinor);
                return (
                  <>
                    <div className="mt-6 flex h-3 w-full overflow-hidden rounded-full bg-white/10 gap-[2px]">
                      <span className="h-full bg-saffron" style={{ width: `${(overview.kpis.totalPendingMinor / total) * 100}%` }} />
                      <span className="h-full bg-mint-bright" style={{ width: `${(overview.kpis.totalAvailableMinor / total) * 100}%` }} />
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-6 max-w-md">
                      <div>
                        <dt className="flex items-center gap-2 text-xs text-white/70">
                          <span aria-hidden="true" className="w-2 h-2 rounded-full bg-saffron" />
                          {L('معلّق (قيد الضمان)', 'Pending (on hold)')}
                        </dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums" dir="ltr">${(overview.kpis.totalPendingMinor / 100).toFixed(2)}</dd>
                      </div>
                      <div>
                        <dt className="flex items-center gap-2 text-xs text-white/70">
                          <span aria-hidden="true" className="w-2 h-2 rounded-full bg-mint-bright" />
                          {L('متاح للسحب', 'Available to withdraw')}
                        </dt>
                        <dd className="mt-1 text-lg font-semibold tabular-nums" dir="ltr">${(overview.kpis.totalAvailableMinor / 100).toFixed(2)}</dd>
                      </div>
                    </dl>
                  </>
                );
              })()}
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
              <section className="min-w-0 lg:col-span-2 rounded-2xl bg-white border border-slate-200">
                <h2 className="px-5 pt-4 pb-1 text-sm font-semibold text-ink">{L('المنصة بالأرقام', 'Platform at a glance')}</h2>
                <dl className="divide-y divide-slate-100">
                  {[
                    { label: L('المستخدمون', 'Users'), val: overview.kpis.totalUsers, sub: L(`${overview.kpis.activeUsers} نشط`, `${overview.kpis.activeUsers} active`) },
                    { label: L('الطلبات', 'Orders'), val: overview.kpis.totalOrders, sub: null },
                    { label: L('الدول النشطة', 'Active countries'), val: overview.kpis.activeCountries, sub: null },
                    { label: L('العملات النشطة', 'Active currencies'), val: overview.kpis.activeCurrencies, sub: null },
                  ].map((k) => (
                    <div key={k.label} className="px-5 py-3 flex items-baseline justify-between gap-4">
                      <dt className="text-sm text-slate-600">
                        {k.label}
                        {k.sub && <span className="text-xs text-slate-400 ms-2">{k.sub}</span>}
                      </dt>
                      <dd className="text-lg font-semibold text-ink tabular-nums">{k.val.toLocaleString()}</dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section className="min-w-0 lg:col-span-3 rounded-2xl bg-white border border-slate-200 p-5">
                <div className="flex items-center justify-between mb-2">
                  <h2 className="text-sm font-semibold text-ink">{L('آخر العمليات الإدارية', 'Latest admin activity')}</h2>
                  <button type="button" onClick={() => setSection('audit')} className="text-sm font-medium text-teal hover:underline">
                    {L('سجل التدقيق', 'Audit log')}
                  </button>
                </div>
                {(overview.recentAuditLogs || []).length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">{L('لا عمليات مسجّلة بعد.', 'No activity recorded yet.')}</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {(overview.recentAuditLogs || []).slice(0, 6).map((a) => (
                      <li key={a.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                        <span className="font-medium text-ink truncate" dir="ltr">{a.action}</span>
                        <span className="text-xs text-slate-500 shrink-0 tabular-nums">{new Date(a.createdAt).toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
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
                  <span className="font-semibold text-[#0A3A35]">{c.code} — {c.nameAr}</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-[#E4F3EC] text-[#0F6B5F] font-bold">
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
            <h2 className="font-semibold text-base text-[#0A3A35]">
              قيد تسوية محاسبي مزدوج (Double-Entry Admin Adjustment)
            </h2>
            <div>
              <label className="block text-xs font-bold mb-1">المستخدم</label>
              <select
                value={adjUserId}
                onChange={(e) => setAdjUserId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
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
                className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
              >
                <option value="AVAILABLE">Available</option>
                <option value="PENDING">Pending</option>
                <option value="POINTS">Points</option>
              </select>
              <select
                value={adjDir}
                onChange={(e) => setAdjDir(e.target.value as 'credit' | 'debit')}
                className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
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
                className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-mono"
              />
            </div>
            <input
              type="text"
              required
              minLength={3}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="سبب التسوية المحاسبية (إلزامي لسجل التدقيق)"
              className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              className="px-6 py-2.5 rounded-lg bg-[#0A3A35] hover:bg-[#0F6B5F] text-white font-bold text-sm"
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
                  <div className="font-semibold text-[#0A3A35]">{r.nameAr} ({r.nameEn})</div>
                  <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100">{r.code}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {r.permissions.map((p) => (
                    <span key={p} className="px-2 py-0.5 rounded bg-[#E4F3EC] text-[#0F6B5F] font-mono text-[11px]">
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
                    <td className="p-3 font-mono font-bold text-[#0F6B5F]">{a.action}</td>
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
            <pre className="text-xs font-mono bg-slate-50 p-4 rounded-lg overflow-x-auto" dir="ltr">
              {JSON.stringify(settings, null, 2)}
            </pre>
          </div>
        )}
      </main>
    </div>
  );
}
