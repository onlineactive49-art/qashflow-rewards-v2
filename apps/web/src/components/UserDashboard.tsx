'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeftRight,
  Banknote,
  Bell,
  Briefcase,
  Compass,
  Copy,
  FileText,
  Globe,
  HelpCircle,
  Home,
  Link2,
  LogOut,
  Package,
  ShieldCheck,
  ShoppingBag,
  User,
  Users,
  Wallet,
} from 'lucide-react';
import type { CountryDto, CurrencyDto, LanguageCode, WalletSummaryDto } from '@qashflow/shared';
import { convertUsdMinorToDisplay } from '@qashflow/shared';
import { apiRequest } from '@/lib/api';
import { UserCommerceSections } from '@/components/UserCommerceSections';
import { UserCpaSection } from '@/components/UserCpaSection';
import { UserTeamSection } from '@/components/UserTeamSection';
import { UserPayoutSupportSections } from '@/components/UserPayoutSupportSections';

type UserSection =
  | 'home'
  | 'earn'
  | 'products'
  | 'digital'
  | 'services'
  | 'affiliate'
  | 'team'
  | 'wallet'
  | 'transactions'
  | 'withdrawals'
  | 'profile'
  | 'support';

interface HomeData {
  profile: {
    id: string;
    email: string;
    fullName: string;
    referralCode: string;
    languageCode: LanguageCode;
    countryCode: string;
    preferredCurrencyCode: string;
    city: string | null;
    storefrontSlug: string | null;
    country: CountryDto;
    currency: CurrencyDto;
  };
  wallet: WalletSummaryDto;
  kpis: {
    availableMinor: number;
    pendingMinor: number;
    reversedMinor: number;
    pointsBalance: number;
    productEarningsMinor: number;
    cpaEarningsMinor: number;
    serviceEarningsMinor: number;
    ordersCount: number;
    referralsCount: number;
  };
  recentTransactions: Array<{
    id: string;
    txType: string;
    status: string;
    amountMinor: number;
    description: string;
    createdAt: string;
  }>;
  recommendedProducts?: Array<{
    id: string;
    slug: string;
    productType: string;
    titleAr: string;
    titleEn: string;
    titleFr: string;
    sellingPriceMinor: number;
    sellerCommissionMinor: number;
    codAllowed: boolean;
  }>;
}

const LABELS = {
  ar: {
    brand: 'QashFlow Rewards',
    tagline: 'منصة التسويق بالعمولة والتجارة الإلكترونية',
    nav: {
      home: 'الرئيسية',
      earn: 'المهام (CPA)',
      products: 'المنتجات الملموسة',
      digital: 'السوق الرقمي',
      services: 'الخدمات الرقمية',
      affiliate: 'روابط التسويق',
      team: 'فريقي (3 مستويات)',
      wallet: 'المحفظة',
      transactions: 'المعاملات',
      withdrawals: 'السحوبات',
      profile: 'الملف الشخصي',
      support: 'الدعم الفني',
    },
    login: 'تسجيل الدخول',
    register: 'إنشاء حساب مسوّق',
    logout: 'خروج',
    available: 'الرصيد المتاح',
    pending: 'الأرباح المعلقة',
    reversed: 'العمولات المعكوسة',
    points: 'رصيد النقاط',
    productEarnings: 'أرباح المنتجات',
    cpaEarnings: 'أرباح CPA',
    serviceEarnings: 'أرباح الخدمات',
    orders: 'عدد الطلبات',
    referrals: 'فريق الإحالة',
    recentTx: 'آخر المعاملات المحاسبية',
    noTx: 'لا توجد معاملات مسجّلة حتى الآن.',
    saveProfile: 'حفظ الإعدادات',
    saved: 'تم تحديث ملفك والعملة بنجاح',
    countryLabel: 'الدولة',
    currencyLabel: 'العملة',
    languageLabel: 'اللغة',
    fullName: 'الاسم الكامل',
    city: 'المدينة',
    storefrontSlug: 'رابط صفحتك التسويقية',
    email: 'البريد الإلكتروني',
    password: 'كلمة المرور (8 أحرف على الأقل)',
    refCodeOpt: 'رمز الداعي (اختياري)',
    complianceBanner:
      'منصة تجارية حقيقية: العمولات تُحتسب حصراً على المبيعات والتحويلات المؤهلة عبر دفتر محاسبي مزدوج (Double-Entry Ledger) — صفر عمولات على التسجيل أو الإيداع.',
    phaseLocked: 'قيد التجهيز ضمن خطة V2.0 المرحلية',
  },
  fr: {
    brand: 'QashFlow Rewards',
    tagline: 'Plateforme E-commerce & Affiliation',
    nav: {
      home: 'Accueil',
      earn: 'Missions CPA',
      products: 'Produits Physiques',
      digital: 'Marché Numérique',
      services: 'Services',
      affiliate: 'Liens Affiliation',
      team: 'Mon Équipe (3 Niv.)',
      wallet: 'Portefeuille',
      transactions: 'Transactions',
      withdrawals: 'Retraits',
      profile: 'Profil',
      support: 'Support',
    },
    login: 'Connexion',
    register: 'Créer un compte',
    logout: 'Déconnexion',
    available: 'Solde Disponible',
    pending: 'Gains En Attente',
    reversed: 'Commissions Annulées',
    points: 'Points',
    productEarnings: 'Gains Produits',
    cpaEarnings: 'Gains CPA',
    serviceEarnings: 'Gains Services',
    orders: 'Commandes',
    referrals: 'Équipe',
    recentTx: 'Dernières transactions',
    noTx: 'Aucune transaction enregistrée.',
    saveProfile: 'Enregistrer',
    saved: 'Profil et devise mis à jour',
    countryLabel: 'Pays',
    currencyLabel: 'Devise',
    languageLabel: 'Langue',
    fullName: 'Nom complet',
    city: 'Ville',
    storefrontSlug: 'Slug boutique affiliée',
    email: 'Adresse e-mail',
    password: 'Mot de passe (8+ caractères)',
    refCodeOpt: 'Code parrain (optionnel)',
    complianceBanner:
      'Plateforme commerciale conforme : les commissions proviennent uniquement de ventes réelles vérifiées via un grand livre en partie double.',
    phaseLocked: 'Prévu dans les prochaines phases de la roadmap V2.0',
  },
  en: {
    brand: 'QashFlow Rewards',
    tagline: 'Social Commerce & Affiliate Platform',
    nav: {
      home: 'Home',
      earn: 'Earn (CPA)',
      products: 'Physical Products',
      digital: 'Digital Marketplace',
      services: 'Digital Services',
      affiliate: 'Affiliate Links',
      team: 'My Team (3 Levels)',
      wallet: 'Wallet',
      transactions: 'Transactions',
      withdrawals: 'Withdrawals',
      profile: 'Profile',
      support: 'Support',
    },
    login: 'Sign In',
    register: 'Create Affiliate Account',
    logout: 'Sign Out',
    available: 'Available Balance',
    pending: 'Pending Balance',
    reversed: 'Reversed Balance',
    points: 'Points Balance',
    productEarnings: 'Product Earnings',
    cpaEarnings: 'CPA Earnings',
    serviceEarnings: 'Service Earnings',
    orders: 'Orders',
    referrals: 'Referrals',
    recentTx: 'Recent Ledger Transactions',
    noTx: 'No transactions recorded yet.',
    saveProfile: 'Save Preferences',
    saved: 'Profile & currency updated successfully',
    countryLabel: 'Country',
    currencyLabel: 'Currency',
    languageLabel: 'Language',
    fullName: 'Full Name',
    city: 'City',
    storefrontSlug: 'Affiliate Storefront Slug',
    email: 'Email Address',
    password: 'Password (min 8 chars)',
    refCodeOpt: 'Sponsor Code (optional)',
    complianceBanner:
      'Real Commerce Platform: Commissions are strictly earned from verified customer sales & qualified conversions via a Double-Entry Financial Ledger.',
    phaseLocked: 'Scheduled in upcoming V2.0 roadmap phases',
  },
} as const;

export function UserDashboard() {
  const [lang, setLang] = useState<LanguageCode>('ar');
  const [section, setSection] = useState<UserSection>('home');
  const [countries, setCountries] = useState<CountryDto[]>([]);
  const [currencies, setCurrencies] = useState<CurrencyDto[]>([]);
  const [detectedCountry, setDetectedCountry] = useState<string>('TN');

  const [homeData, setHomeData] = useState<HomeData | null>(null);
  const [allTx, setAllTx] = useState<HomeData['recentTransactions']>([]);
  const [notifications, setNotifications] = useState<Array<{ id: string; title: string; body: string; readAt: string | null; createdAt: string }>>([]);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [showNotifs, setShowNotifs] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);

  // Auth form state
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [refCode, setRefCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Profile form state
  const [profName, setProfName] = useState('');
  const [profCountry, setProfCountry] = useState('TN');
  const [profCurrency, setProfCurrency] = useState('TND');
  const [profCity, setProfCity] = useState('');
  const [profSlug, setProfSlug] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const t = LABELS[lang];

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (ref) setRefCode(ref.toUpperCase());
  }, []);

  const notify = (ok: boolean, msg: string) => {
    setToast({ ok, msg });
    setTimeout(() => setToast(null), 4000);
  };

  const loadGeo = useCallback(async () => {
    try {
      const [det, cs, currs] = await Promise.all([
        apiRequest<{ country: CountryDto; currency: CurrencyDto }>('/geo/detect'),
        apiRequest<CountryDto[]>('/geo/countries'),
        apiRequest<CurrencyDto[]>('/geo/currencies'),
      ]);
      setDetectedCountry(det.data.country.code);
      setCountries(cs.data);
      setCurrencies(currs.data);
    } catch {
      // ignore initial offline error
    }
  }, []);

  const loadHome = useCallback(async () => {
    const token = localStorage.getItem('qf_v2_user_access');
    if (!token) {
      setHomeData(null);
      setLoading(false);
      return;
    }
    try {
      const [h, tx, nt] = await Promise.all([
        apiRequest<HomeData>('/dashboard/home', { tokenKey: 'qf_v2_user' }),
        apiRequest<HomeData['recentTransactions']>('/wallet/transactions?limit=50', {
          tokenKey: 'qf_v2_user',
        }),
        apiRequest<{ unreadCount: number; items: Array<{ id: string; title: string; body: string; readAt: string | null; createdAt: string }> }>(
          '/notifications',
          { tokenKey: 'qf_v2_user' }
        ).catch(() => ({ data: { unreadCount: 0, items: [] } })),
      ]);
      setHomeData(h.data);
      setAllTx(tx.data);
      setUnreadNotifs(nt.data.unreadCount);
      setNotifications(nt.data.items);
      setLang(h.data.profile.languageCode);
      setProfName(h.data.profile.fullName);
      setProfCountry(h.data.profile.countryCode);
      setProfCurrency(h.data.profile.preferredCurrencyCode);
      setProfCity(h.data.profile.city || '');
      setProfSlug(h.data.profile.storefrontSlug || '');
    } catch {
      setHomeData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGeo();
    void loadHome();
  }, [loadGeo, loadHome]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    try {
      const endpoint = authMode === 'register' ? '/auth/register' : '/auth/login';
      const body =
        authMode === 'register'
          ? {
              email,
              password,
              fullName,
              languageCode: lang,
              countryCode: detectedCountry,
              ...(refCode.trim() ? { referralCode: refCode.trim() } : {}),
            }
          : { email, password };

      const res = await apiRequest<{ accessToken: string; refreshToken: string }>(endpoint, {
        method: 'POST',
        body,
      });
      localStorage.setItem('qf_v2_user_access', res.data.accessToken);
      localStorage.setItem('qf_v2_user_refresh', res.data.refreshToken);
      await loadHome();
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    const refresh = localStorage.getItem('qf_v2_user_refresh');
    if (refresh) {
      await apiRequest('/auth/logout', { method: 'POST', body: { refreshToken: refresh } }).catch(() => {});
    }
    localStorage.removeItem('qf_v2_user_access');
    localStorage.removeItem('qf_v2_user_refresh');
    setHomeData(null);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiRequest('/me/profile', {
        method: 'PATCH',
        tokenKey: 'qf_v2_user',
        body: {
          fullName: profName,
          languageCode: lang,
          countryCode: profCountry,
          preferredCurrencyCode: profCurrency,
          ...(profCity.trim() ? { city: profCity.trim() } : {}),
          ...(profSlug.trim() ? { storefrontSlug: profSlug.trim() } : {}),
        },
      });
      await loadHome();
      notify(true, t.saved);
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavingProfile(false);
    }
  }

  const navItems: Array<{ key: UserSection; label: string; icon: React.ComponentType<{ className?: string }>; phase: number }> = [
    { key: 'home', label: t.nav.home, icon: Home, phase: 1 },
    { key: 'earn', label: t.nav.earn, icon: Compass, phase: 3 },
    { key: 'products', label: t.nav.products, icon: ShoppingBag, phase: 2 },
    { key: 'digital', label: t.nav.digital, icon: Package, phase: 2 },
    { key: 'services', label: t.nav.services, icon: Briefcase, phase: 2 },
    { key: 'affiliate', label: t.nav.affiliate, icon: Link2, phase: 2 },
    { key: 'team', label: t.nav.team, icon: Users, phase: 4 },
    { key: 'wallet', label: t.nav.wallet, icon: Wallet, phase: 1 },
    { key: 'transactions', label: t.nav.transactions, icon: ArrowLeftRight, phase: 1 },
    { key: 'withdrawals', label: t.nav.withdrawals, icon: Banknote, phase: 5 },
    { key: 'profile', label: t.nav.profile, icon: User, phase: 1 },
    { key: 'support', label: t.nav.support, icon: HelpCircle, phase: 5 },
  ];

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-[#0F2854] font-bold">
        QashFlow Rewards V2...
      </div>
    );
  }

  // Unauthenticated Fintech Entry Screen
  if (!homeData) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0F2854] text-white flex items-center justify-center font-extrabold">
              Q
            </div>
            <div>
              <div className="font-extrabold text-[#0F2854] text-base">{t.brand}</div>
              <div className="text-[11px] text-slate-500">{t.tagline}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={detectedCountry}
              onChange={(e) => setDetectedCountry(e.target.value)}
              className="rounded-xl border border-[#BDE8F5] bg-[#EBF7FC] text-[#1C4D8D] text-xs font-bold px-3 py-2"
            >
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {lang === 'ar' ? c.nameAr : lang === 'fr' ? c.nameFr : c.nameEn} ({c.defaultCurrencyCode})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setLang(lang === 'ar' ? 'fr' : lang === 'fr' ? 'en' : 'ar')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C4D8D] text-white px-3 py-2 text-xs font-bold"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang.toUpperCase()}</span>
            </button>
            <Link
              href="/admin"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-[#0F2854] hover:bg-slate-50"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#1C4D8D]" />
              <span>/admin</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
          <div className="w-full max-w-4xl grid md:grid-cols-12 gap-6 items-stretch">
            <div className="md:col-span-5 rounded-3xl bg-[#0F2854] text-white p-7 flex flex-col justify-between shadow-xl">
              <div className="space-y-4">
                <span className="inline-block px-3 py-1 rounded-full bg-white/10 text-[#BDE8F5] text-xs font-bold">
                  QashFlow V2.0 · Full Commerce & Fintech Suite
                </span>
                <h1 className="text-2xl sm:text-3xl font-extrabold leading-snug">{t.tagline}</h1>
                <p className="text-sm text-[#BDE8F5]/90 leading-relaxed">{t.complianceBanner}</p>
              </div>
              <div className="mt-8 pt-5 border-t border-white/15 grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-white/10 p-3">
                  <div className="text-[#BDE8F5]">Double-Entry</div>
                  <div className="font-extrabold mt-0.5">PostgreSQL Ledger</div>
                </div>
                <div className="rounded-xl bg-white/10 p-3">
                  <div className="text-[#BDE8F5]">Multi-Country</div>
                  <div className="font-extrabold mt-0.5">16+ MENA & Global</div>
                </div>
              </div>
            </div>

            <div className="md:col-span-7 rounded-3xl bg-white border border-slate-200 p-7 sm:p-8 shadow-sm">
              <div className="flex gap-2 p-1 rounded-2xl bg-slate-100 mb-6">
                <button
                  type="button"
                  onClick={() => setAuthMode('register')}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-bold transition-colors ${
                    authMode === 'register' ? 'bg-[#0F2854] text-white' : 'text-slate-600'
                  }`}
                >
                  {t.register}
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('login')}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-bold transition-colors ${
                    authMode === 'login' ? 'bg-[#0F2854] text-white' : 'text-slate-600'
                  }`}
                >
                  {t.login}
                </button>
              </div>

              {toast && (
                <div
                  className={`mb-4 rounded-xl px-4 py-3 text-xs font-bold ${
                    toast.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                  }`}
                >
                  {toast.msg}
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-4">
                {authMode === 'register' && (
                  <div>
                    <label className="block text-xs font-bold mb-1">{t.fullName}</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#1C4D8D]"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-bold mb-1">{t.email}</label>
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#1C4D8D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{t.password}</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#1C4D8D]"
                  />
                </div>
                {authMode === 'register' && (
                  <div>
                    <label className="block text-xs font-bold mb-1">{t.refCodeOpt}</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={refCode}
                      onChange={(e) => setRefCode(e.target.value)}
                      placeholder="QF..."
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono uppercase outline-none focus:border-[#1C4D8D]"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full py-3 rounded-xl bg-[#1C4D8D] hover:bg-[#163E73] text-white font-bold text-sm transition-colors disabled:opacity-50"
                >
                  {authBusy ? '...' : authMode === 'register' ? t.register : t.login}
                </button>
              </form>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const curr = homeData.profile.currency;
  const fmtMinor = (minor: number) => convertUsdMinorToDisplay(minor, curr, lang).formatted;

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Fintech Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-[#0F2854] text-white flex-col justify-between p-4 sticky top-0 h-screen overflow-y-auto">
        <div>
          <div className="px-3 py-3 mb-4 border-b border-white/10">
            <div className="font-extrabold text-lg">{t.brand}</div>
            <div className="text-[11px] text-[#BDE8F5]/80 mt-0.5">
              {homeData.profile.countryCode} · {homeData.profile.preferredCurrencyCode}
            </div>
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setSection(item.key)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold transition-colors ${
                    active ? 'bg-[#1C4D8D] text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.phase > 5 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-[#BDE8F5]">
                      P{item.phase}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="mt-4 w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold"
        >
          <LogOut className="w-4 h-4" />
          <span>{t.logout}</span>
        </button>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div>
            <div className="font-extrabold text-sm sm:text-base text-[#0F2854]">
              {homeData.profile.fullName}
            </div>
            <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
              {homeData.profile.email} · {homeData.profile.referralCode}
            </div>
          </div>
          <div className="flex items-center gap-2 relative">
            <button
              type="button"
              onClick={() => setShowNotifs((v) => !v)}
              className="relative p-2 rounded-xl border border-slate-200 text-[#0F2854] hover:bg-slate-50"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifs > 0 && (
                <span className="absolute -top-1 -end-1 px-1.5 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-bold">
                  {unreadNotifs}
                </span>
              )}
            </button>
            {showNotifs && (
              <div className="absolute top-12 end-0 w-80 rounded-2xl bg-white border border-slate-200 shadow-xl p-4 z-50 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-xs text-[#0F2854]">
                    {lang === 'ar' ? 'الإشعارات' : 'Notifications'}
                  </span>
                  {unreadNotifs > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest('/notifications/read-all', { method: 'POST', tokenKey: 'qf_v2_user' });
                        setUnreadNotifs(0);
                        setNotifications((list) => list.map((n) => ({ ...n, readAt: n.readAt || new Date().toISOString() })));
                      }}
                      className="text-[11px] font-bold text-[#1C4D8D] hover:underline"
                    >
                      {lang === 'ar' ? 'قراءة الكل' : 'Mark all read'}
                    </button>
                  )}
                </div>
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    {lang === 'ar' ? 'لا توجد إشعارات حالياً.' : 'No notifications yet.'}
                  </p>
                ) : (
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <div key={n.id} className={`py-2 text-xs ${n.readAt ? 'opacity-65' : ''}`}>
                        <div className="font-bold text-[#0F2854]">{n.title}</div>
                        <div className="text-slate-600 mt-0.5">{n.body}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(homeData.profile.referralCode);
                notify(true, homeData.profile.referralCode);
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#EBF7FC] border border-[#BDE8F5] text-xs font-bold text-[#1C4D8D]"
            >
              <Copy className="w-3.5 h-3.5" />
              <span className="font-mono">{homeData.profile.referralCode}</span>
            </button>
            <button
              type="button"
              onClick={() => setLang(lang === 'ar' ? 'fr' : lang === 'fr' ? 'en' : 'ar')}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1C4D8D] text-white text-xs font-bold"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang.toUpperCase()}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Mobile Scrollable Nav */}
        <div className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 flex gap-1.5 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setSection(item.key)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap ${
                section === item.key ? 'bg-[#0F2854] text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {toast && (
          <div className="px-4 sm:px-6 pt-4">
            <div
              className={`rounded-xl px-4 py-3 text-xs font-bold ${
                toast.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'
              }`}
            >
              {toast.msg}
            </div>
          </div>
        )}

        <main className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-6">
          {section === 'home' && (
            <>
              {/* 4 Ledger Balance Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-2xl bg-[#0F2854] text-white p-5">
                  <div className="text-xs text-[#BDE8F5]">{t.available}</div>
                  <div className="text-2xl font-extrabold mt-2 tabular-nums">
                    {homeData.wallet.availableDisplayFormatted}
                  </div>
                  <div className="text-[11px] text-[#BDE8F5]/80 mt-1 font-mono" dir="ltr">
                    ${(homeData.wallet.availableMinor / 100).toFixed(2)} USD
                  </div>
                </div>
                <div className="rounded-2xl bg-white border border-slate-200 p-5">
                  <div className="text-xs text-amber-700 font-bold">{t.pending}</div>
                  <div className="text-2xl font-extrabold text-[#0F2854] mt-2 tabular-nums">
                    {homeData.wallet.pendingDisplayFormatted}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 font-mono" dir="ltr">
                    ${(homeData.wallet.pendingMinor / 100).toFixed(2)} USD
                  </div>
                </div>
                <div className="rounded-2xl bg-white border border-slate-200 p-5">
                  <div className="text-xs text-red-600 font-bold">{t.reversed}</div>
                  <div className="text-2xl font-extrabold text-[#0F2854] mt-2 tabular-nums">
                    {homeData.wallet.reversedDisplayFormatted}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 font-mono" dir="ltr">
                    ${(homeData.wallet.reversedMinor / 100).toFixed(2)} USD
                  </div>
                </div>
                <div className="rounded-2xl bg-[#EBF7FC] border border-[#BDE8F5] p-5">
                  <div className="text-xs text-[#1C4D8D] font-bold">{t.points}</div>
                  <div className="text-2xl font-extrabold text-[#0F2854] mt-2 tabular-nums">
                    {homeData.wallet.pointsBalance.toLocaleString()}
                  </div>
                  <div className="text-[11px] text-[#1C4D8D] mt-1">
                    {homeData.profile.countryCode} · {homeData.profile.preferredCurrencyCode}
                  </div>
                </div>
              </div>

              {/* Channel Breakdown KPIs */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                {[
                  { label: t.productEarnings, val: fmtMinor(homeData.kpis.productEarningsMinor) },
                  { label: t.serviceEarnings, val: fmtMinor(homeData.kpis.serviceEarningsMinor) },
                  { label: t.cpaEarnings, val: fmtMinor(homeData.kpis.cpaEarningsMinor) },
                  { label: t.orders, val: String(homeData.kpis.ordersCount) },
                  { label: t.referrals, val: String(homeData.kpis.referralsCount) },
                ].map((k) => (
                  <div key={k.label} className="rounded-2xl bg-white border border-slate-200 p-4">
                    <div className="text-[11px] text-slate-500 font-semibold">{k.label}</div>
                    <div className="text-lg font-extrabold text-[#0F2854] mt-1 tabular-nums">{k.val}</div>
                  </div>
                ))}
              </div>

              {/* Recommended Products to Promote */}
              {homeData.recommendedProducts && homeData.recommendedProducts.length > 0 && (
                <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-extrabold text-base text-[#0F2854]">
                      {lang === 'ar' ? 'المنتجات المقترحة للتسويق' : 'Recommended Products to Promote'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setSection('products')}
                      className="text-xs font-bold text-[#1C4D8D] hover:underline"
                    >
                      {t.nav.products}
                    </button>
                  </div>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {homeData.recommendedProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSection(p.productType === 'digital' ? 'digital' : 'products')}
                        className="text-start rounded-xl border border-slate-200 p-3.5 hover:border-[#1C4D8D] transition-colors space-y-1.5"
                      >
                        <div className="text-[10px] font-bold text-[#1C4D8D] uppercase">
                          {p.productType === 'digital' ? 'Digital' : 'COD Physical'}
                        </div>
                        <div className="font-extrabold text-xs text-[#0F2854] line-clamp-2">
                          {lang === 'ar' ? p.titleAr : lang === 'fr' ? p.titleFr : p.titleEn}
                        </div>
                        <div className="flex items-center justify-between pt-1 text-[11px] tabular-nums">
                          <span className="text-slate-500">{fmtMinor(p.sellingPriceMinor)}</span>
                          <span className="font-extrabold text-emerald-700">+{fmtMinor(p.sellerCommissionMinor)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Recent Transactions */}
              <div className="rounded-2xl bg-white border border-slate-200 p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
                    <FileText className="w-4 h-4 text-[#1C4D8D]" />
                    <span>{t.recentTx}</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('transactions')}
                    className="text-xs font-bold text-[#1C4D8D] hover:underline"
                  >
                    {t.nav.transactions}
                  </button>
                </div>
                {homeData.recentTransactions.length === 0 ? (
                  <p className="text-sm text-slate-500 py-6 text-center">{t.noTx}</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {homeData.recentTransactions.map((tx) => (
                      <div key={tx.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                        <div>
                          <div className="font-bold text-[#0F2854]">{tx.description}</div>
                          <div className="text-xs text-slate-500">
                            {tx.txType} · {new Date(tx.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <div className="text-end tabular-nums font-extrabold text-[#1C4D8D]">
                          {fmtMinor(tx.amountMinor)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {section === 'earn' && <UserCpaSection lang={lang} currency={curr} notify={notify} />}

          {section === 'team' && <UserTeamSection lang={lang} currency={curr} notify={notify} />}

          {(section === 'products' || section === 'digital' || section === 'services' || section === 'affiliate') && (
            <UserCommerceSections
              section={section}
              lang={lang}
              countryCode={homeData.profile.countryCode}
              currency={curr}
              notify={notify}
              onOrderCreated={() => void loadHome()}
            />
          )}

          {section === 'wallet' && (
            <div className="space-y-4">
              <h1 className="text-2xl font-extrabold text-[#0F2854]">{t.nav.wallet}</h1>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { title: t.available, val: homeData.wallet.availableDisplayFormatted, tone: 'bg-[#0F2854] text-white' },
                  { title: t.pending, val: homeData.wallet.pendingDisplayFormatted, tone: 'bg-amber-50 border border-amber-200 text-amber-900' },
                  { title: t.reversed, val: homeData.wallet.reversedDisplayFormatted, tone: 'bg-red-50 border border-red-200 text-red-900' },
                  { title: t.points, val: homeData.wallet.pointsBalance.toLocaleString(), tone: 'bg-[#EBF7FC] border border-[#BDE8F5] text-[#0F2854]' },
                ].map((card) => (
                  <div key={card.title} className={`rounded-2xl p-5 ${card.tone}`}>
                    <div className="text-xs font-bold opacity-80">{card.title}</div>
                    <div className="text-2xl font-extrabold mt-2 tabular-nums">{card.val}</div>
                  </div>
                ))}
              </div>
              <div className="rounded-2xl bg-white border border-slate-200 p-5 text-xs text-slate-600 leading-relaxed">
                {t.complianceBanner}
              </div>
            </div>
          )}

          {section === 'transactions' && (
            <div className="rounded-2xl bg-white border border-slate-200 p-5">
              <h1 className="text-xl font-extrabold text-[#0F2854] mb-4">{t.nav.transactions}</h1>
              {allTx.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">{t.noTx}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="border-b border-slate-200 text-xs text-slate-500">
                      <tr>
                        <th className="py-2.5 text-start">الوصف</th>
                        <th className="py-2.5 text-start">النوع</th>
                        <th className="py-2.5 text-start">الحالة</th>
                        <th className="py-2.5 text-end">القيمة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {allTx.map((tx) => (
                        <tr key={tx.id}>
                          <td className="py-3 font-semibold text-[#0F2854]">{tx.description}</td>
                          <td className="py-3 font-mono text-xs text-slate-500">{tx.txType}</td>
                          <td className="py-3">
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#EBF7FC] text-[#1C4D8D]">
                              {tx.status}
                            </span>
                          </td>
                          <td className="py-3 text-end font-extrabold tabular-nums">
                            {fmtMinor(tx.amountMinor)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {section === 'profile' && (
            <form onSubmit={handleSaveProfile} className="rounded-2xl bg-white border border-slate-200 p-6 max-w-2xl space-y-4">
              <h1 className="text-xl font-extrabold text-[#0F2854]">{t.nav.profile}</h1>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold mb-1">{t.fullName}</label>
                  <input
                    type="text"
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{t.languageLabel}</label>
                  <select
                    value={lang}
                    onChange={(e) => setLang(e.target.value as LanguageCode)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  >
                    <option value="ar">العربية (RTL)</option>
                    <option value="fr">Français (LTR)</option>
                    <option value="en">English (LTR)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{t.countryLabel}</label>
                  <select
                    value={profCountry}
                    onChange={(e) => {
                      const nextCode = e.target.value;
                      setProfCountry(nextCode);
                      const found = countries.find((c) => c.code === nextCode);
                      if (found) setProfCurrency(found.defaultCurrencyCode);
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  >
                    {countries.map((c) => (
                      <option key={c.code} value={c.code}>
                        {lang === 'ar' ? c.nameAr : lang === 'fr' ? c.nameFr : c.nameEn} ({c.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{t.currencyLabel}</label>
                  <select
                    value={profCurrency}
                    onChange={(e) => setProfCurrency(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  >
                    {currencies.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {lang === 'ar' ? c.nameAr : c.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{t.city}</label>
                  <input
                    type="text"
                    value={profCity}
                    onChange={(e) => setProfCity(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{t.storefrontSlug}</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={profSlug}
                    onChange={(e) => setProfSlug(e.target.value)}
                    placeholder="my-store"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-6 py-2.5 rounded-xl bg-[#1C4D8D] hover:bg-[#163E73] text-white font-bold text-sm"
              >
                {savingProfile ? '...' : t.saveProfile}
              </button>
            </form>
          )}

          {(section === 'withdrawals' || section === 'support') && (
            <UserPayoutSupportSections
              section={section}
              lang={lang}
              currency={curr}
              availableMinor={homeData.wallet.availableMinor}
              notify={notify}
              onWalletChanged={() => void loadHome()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
