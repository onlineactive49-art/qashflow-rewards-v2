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


const COPY = {
  ar: {
    heroTitle: 'كل ربح له مسار تراه بعينك',
    heroBody: 'سوّق منتجات حقيقية أو أنجز مهام مدفوعة، وتابع عمولتك خطوة بخطوة حتى تصل إلى حسابك.',
    flow: [
      { title: 'بيع أو مهمة مكتملة', body: 'تُسجَّل عمولتك فور تأكيد الطلب أو المهمة.' },
      { title: 'رصيد معلّق', body: 'فترة ضمان قصيرة حتى يتم التسليم أو اعتماد التحويل.' },
      { title: 'رصيد متاح', body: 'يصبح المبلغ لك بالكامل وجاهزاً للسحب.' },
      { title: 'سحب إلى حسابك', body: 'اختر وسيلة الدفع المتاحة في بلدك.' },
    ],
    trust: 'لا عمولات على التسجيل أو الإيداع. الأرباح تأتي من مبيعات وتحويلات مؤكدة فقط.',
    welcome: 'أهلاً',
    yourAvailable: 'رصيدك المتاح',
    withdraw: 'اسحب أرباحك',
    startTask: 'ابدأ مهمة',
    flowTitle: 'أين أموالك الآن',
    pendingHint: 'تصبح متاحة بعد فترة الضمان',
    reversedHint: 'طلبات مرتجعة أو تحويلات ملغاة',
    noEarnings: 'لا أرباح بعد. ابدأ بمهمة أو شارك رابط منتج لتظهر أول عمولة هنا.',
    earningsBy: 'أرباحك حسب المصدر',
    promote: 'منتجات تربح منها الآن',
    youEarn: 'عمولتك',
    price: 'السعر',
    seeAll: 'عرض الكل',
    groups: { earn: 'اربح', money: 'أموالي', account: 'حسابي' },
    copyCode: 'انسخ رمز الدعوة',
    copied: 'تم نسخ رمز الدعوة',
    notifications: 'الإشعارات',
    markAll: 'تحديد الكل كمقروء',
    noNotifs: 'لا إشعارات جديدة.',
    loading: 'جارٍ تحميل حسابك…',
    switchLang: 'تغيير اللغة',
    detectedIn: 'بلدك',
    digital: 'رقمي',
    cod: 'دفع عند الاستلام',
  },
  fr: {
    heroTitle: 'Chaque gain suit un chemin visible',
    heroBody: 'Vendez de vrais produits ou réalisez des missions payées, et suivez votre commission jusqu’à votre compte.',
    flow: [
      { title: 'Vente ou mission validée', body: 'Votre commission est enregistrée dès la confirmation.' },
      { title: 'Solde en attente', body: 'Courte période de garantie jusqu’à la livraison ou validation.' },
      { title: 'Solde disponible', body: 'Le montant vous appartient et peut être retiré.' },
      { title: 'Retrait sur votre compte', body: 'Choisissez un moyen de paiement disponible dans votre pays.' },
    ],
    trust: 'Aucune commission sur l’inscription ou les dépôts. Les gains viennent uniquement de ventes et conversions confirmées.',
    welcome: 'Bonjour',
    yourAvailable: 'Votre solde disponible',
    withdraw: 'Retirer mes gains',
    startTask: 'Commencer une mission',
    flowTitle: 'Où en est votre argent',
    pendingHint: 'Disponible après la période de garantie',
    reversedHint: 'Retours ou conversions annulées',
    noEarnings: 'Pas encore de gains. Lancez une mission ou partagez un lien produit.',
    earningsBy: 'Gains par source',
    promote: 'Produits rentables à promouvoir',
    youEarn: 'Votre gain',
    price: 'Prix',
    seeAll: 'Tout voir',
    groups: { earn: 'Gagner', money: 'Mon argent', account: 'Mon compte' },
    copyCode: 'Copier le code parrain',
    copied: 'Code parrain copié',
    notifications: 'Notifications',
    markAll: 'Tout marquer comme lu',
    noNotifs: 'Aucune nouvelle notification.',
    loading: 'Chargement de votre compte…',
    switchLang: 'Changer de langue',
    detectedIn: 'Votre pays',
    digital: 'Numérique',
    cod: 'Paiement à la livraison',
  },
  en: {
    heroTitle: 'Every earning follows a path you can see',
    heroBody: 'Promote real products or complete paid tasks, and follow each commission until it reaches your account.',
    flow: [
      { title: 'Sale or task completed', body: 'Your commission is recorded as soon as it is confirmed.' },
      { title: 'Pending balance', body: 'A short guarantee period until delivery or approval.' },
      { title: 'Available balance', body: 'The money is yours and ready to withdraw.' },
      { title: 'Withdraw to your account', body: 'Pick a payout method available in your country.' },
    ],
    trust: 'No commissions on sign-ups or deposits. Earnings come only from confirmed sales and conversions.',
    welcome: 'Hi',
    yourAvailable: 'Your available balance',
    withdraw: 'Withdraw earnings',
    startTask: 'Start a task',
    flowTitle: 'Where your money is now',
    pendingHint: 'Becomes available after the guarantee period',
    reversedHint: 'Returned orders or cancelled conversions',
    noEarnings: 'No earnings yet. Start a task or share a product link to see your first commission here.',
    earningsBy: 'Earnings by source',
    promote: 'Products you can earn from now',
    youEarn: 'You earn',
    price: 'Price',
    seeAll: 'See all',
    groups: { earn: 'Earn', money: 'My money', account: 'Account' },
    copyCode: 'Copy invite code',
    copied: 'Invite code copied',
    notifications: 'Notifications',
    markAll: 'Mark all as read',
    noNotifs: 'No new notifications.',
    loading: 'Loading your account…',
    switchLang: 'Change language',
    detectedIn: 'Your country',
    digital: 'Digital',
    cod: 'Cash on delivery',
  },
} as const;

function QfMark({ className = '' }: { className?: string }) {
  // Brand mark: a Q whose tail is a flow arrow
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" className={className}>
      <rect width="40" height="40" rx="11" fill="#0A3A35" />
      <circle cx="19" cy="19" r="9.5" fill="none" stroke="#FFB020" strokeWidth="4" />
      <path d="M24.5 24.5 L31 31" stroke="#FFFFFF" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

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
  const cx = COPY[lang];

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
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-paper text-ink" role="status">
        <QfMark className="w-12 h-12" />
        <span className="text-sm text-slate-500">{cx.loading}</span>
      </div>
    );
  }

  const cycleLang = () => setLang(lang === 'ar' ? 'fr' : lang === 'fr' ? 'en' : 'ar');
  const inputCls =
    'w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm text-ink placeholder:text-slate-400 transition-colors hover:border-slate-400';

  // ---------------------------------------------------------------- Sign in / Sign up
  if (!homeData) {
    return (
      <div className="min-h-screen bg-paper flex flex-col">
        <header className="px-4 sm:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <QfMark className="w-9 h-9" />
            <span className="font-semibold text-ink text-lg tracking-tight" dir="ltr">
              QashFlow
            </span>
          </div>
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="qf-country">
              {cx.detectedIn}
            </label>
            <select
              id="qf-country"
              value={detectedCountry}
              onChange={(e) => setDetectedCountry(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white text-ink text-xs font-medium px-2.5 py-2"
            >
              {countries.map((co) => (
                <option key={co.code} value={co.code}>
                  {lang === 'ar' ? co.nameAr : lang === 'fr' ? co.nameFr : co.nameEn}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={cycleLang}
              aria-label={cx.switchLang}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white text-ink px-2.5 py-2 text-xs font-medium hover:border-teal"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'العربية' : lang === 'fr' ? 'Français' : 'English'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-8 pb-10 pt-4 lg:pt-10">
          <div className="mx-auto w-full max-w-6xl grid lg:grid-cols-[minmax(0,1fr)_420px] gap-8 lg:gap-14 items-start">
            {/* The flow: how money moves on QashFlow */}
            <section className="order-2 lg:order-1 lg:pt-6">
              <h1 className="text-[2rem] sm:text-5xl font-bold text-ink leading-[1.15] max-w-xl">{cx.heroTitle}</h1>
              <p className="mt-4 text-base sm:text-lg text-slate-600 max-w-lg leading-relaxed">{cx.heroBody}</p>

              <ol className="mt-10 relative max-w-md">
                <span
                  aria-hidden="true"
                  className="absolute top-3 bottom-3 start-[15px] w-[2px] bg-gradient-to-b from-ink via-saffron to-mint-bright"
                />
                {cx.flow.map((step, i) => (
                  <li key={step.title} className="relative flex gap-4 pb-7 last:pb-0">
                    <span
                      className={`relative z-10 mt-0.5 w-8 h-8 shrink-0 rounded-full grid place-items-center text-sm font-bold tabular-nums ring-4 ring-paper ${
                        i === 0
                          ? 'bg-ink text-white'
                          : i === 1
                            ? 'bg-saffron text-ink'
                            : i === 2
                              ? 'bg-mint-bright text-white'
                              : 'bg-white text-ink border-2 border-ink'
                      }`}
                    >
                      {i + 1}
                    </span>
                    <div>
                      <div className="font-semibold text-ink">{step.title}</div>
                      <div className="text-sm text-slate-500 mt-0.5">{step.body}</div>
                    </div>
                  </li>
                ))}
              </ol>

              <p className="mt-10 max-w-md text-sm text-slate-500 border-s-2 border-saffron ps-3">{cx.trust}</p>
            </section>

            {/* Auth card */}
            <section className="order-1 lg:order-2 rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 shadow-[0_1px_0_rgba(10,58,53,0.04),0_12px_32px_-12px_rgba(10,58,53,0.18)]">
              <div role="tablist" className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 mb-7">
                {(['register', 'login'] as const).map((mode) => (
                  <button
                    key={mode}
                    role="tab"
                    aria-selected={authMode === mode}
                    type="button"
                    onClick={() => setAuthMode(mode)}
                    className={`py-2.5 rounded-lg text-sm font-semibold transition-colors ${
                      authMode === mode ? 'bg-white text-ink shadow-sm' : 'text-slate-500 hover:text-ink'
                    }`}
                  >
                    {mode === 'register' ? t.register : t.login}
                  </button>
                ))}
              </div>

              {toast && (
                <div
                  role="alert"
                  className={`mb-5 rounded-lg px-4 py-3 text-sm ${
                    toast.ok ? 'bg-mint text-ink' : 'bg-coral-soft text-coral'
                  }`}
                >
                  {toast.msg}
                </div>
              )}

              <form onSubmit={handleAuthSubmit} className="space-y-4">
                {authMode === 'register' && (
                  <div>
                    <label htmlFor="qf-name" className="block text-sm font-medium text-ink mb-1.5">
                      {t.fullName}
                    </label>
                    <input id="qf-name" type="text" required autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputCls} />
                  </div>
                )}
                <div>
                  <label htmlFor="qf-email" className="block text-sm font-medium text-ink mb-1.5">
                    {t.email}
                  </label>
                  <input id="qf-email" type="email" required dir="ltr" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label htmlFor="qf-pass" className="block text-sm font-medium text-ink mb-1.5">
                    {t.password}
                  </label>
                  <input
                    id="qf-pass"
                    type="password"
                    required
                    minLength={8}
                    dir="ltr"
                    autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={inputCls}
                  />
                </div>
                {authMode === 'register' && (
                  <div>
                    <label htmlFor="qf-ref" className="block text-sm font-medium text-ink mb-1.5">
                      {t.refCodeOpt}
                    </label>
                    <input id="qf-ref" type="text" dir="ltr" value={refCode} onChange={(e) => setRefCode(e.target.value.toUpperCase())} placeholder="QF…" className={`${inputCls} font-mono tracking-wider`} />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={authBusy}
                  className="w-full mt-2 py-3.5 rounded-lg bg-ink hover:bg-ink-soft text-white font-semibold text-base transition-colors disabled:opacity-60"
                >
                  {authBusy ? '…' : authMode === 'register' ? t.register : t.login}
                </button>
              </form>
            </section>
          </div>
        </main>
      </div>
    );
  }

  const curr = homeData.profile.currency;
  const fmtMinor = (minor: number) => convertUsdMinorToDisplay(minor, curr, lang).formatted;
  const w = homeData.wallet;
  const flowTotal = Math.max(1, w.availableMinor + w.pendingMinor + w.reversedMinor);
  const pct = (v: number) => `${Math.max(0, (v / flowTotal) * 100)}%`;
  const hasMoney = w.availableMinor + w.pendingMinor + w.reversedMinor > 0;
  const firstName = homeData.profile.fullName.split(' ')[0];
  const barOrigin = lang === 'ar' ? 'right' : 'left';

  const navGroups: Array<{ label: string | null; keys: UserSection[] }> = [
    { label: null, keys: ['home'] },
    { label: cx.groups.earn, keys: ['earn', 'products', 'digital', 'services', 'affiliate', 'team'] },
    { label: cx.groups.money, keys: ['wallet', 'transactions', 'withdrawals'] },
    { label: cx.groups.account, keys: ['profile', 'support'] },
  ];
  const navByKey = new Map(navItems.map((n) => [n.key, n]));

  return (
    <div className="min-h-screen bg-paper flex">
      {/* Sidebar */}
      <aside className="on-ink hidden lg:flex w-64 shrink-0 bg-ink text-white flex-col justify-between sticky top-0 h-screen overflow-y-auto">
        <div className="p-4">
          <div className="flex items-center gap-2.5 px-2 pt-1 pb-6">
            <QfMark className="w-9 h-9 [&>rect]:fill-white/10" />
            <span className="font-semibold text-lg tracking-tight" dir="ltr">
              QashFlow
            </span>
          </div>
          <nav className="space-y-5" aria-label="Main">
            {navGroups.map((g) => (
              <div key={g.label || 'root'}>
                {g.label && <div className="px-3 pb-1.5 text-xs text-mint-line/60">{g.label}</div>}
                <div className="space-y-0.5">
                  {g.keys.map((k) => {
                    const item = navByKey.get(k);
                    if (!item) return null;
                    const Icon = item.icon;
                    const active = section === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setSection(item.key)}
                        aria-current={active ? 'page' : undefined}
                        className={`relative w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                          active ? 'bg-white/10 text-white font-semibold' : 'text-white/70 hover:bg-white/5 hover:text-white'
                        }`}
                      >
                        {active && <span aria-hidden="true" className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-saffron" />}
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-saffron' : ''}`} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>
        <div className="p-4 border-t border-white/10">
          <div className="px-2 pb-3 text-xs text-white/60 truncate" dir="ltr">
            {homeData.profile.email}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-white/80 hover:bg-white/10 hover:text-white"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-paper/90 backdrop-blur border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <QfMark className="w-8 h-8 lg:hidden shrink-0" />
            <div className="font-semibold text-ink truncate">
              {cx.welcome}، {firstName}
            </div>
          </div>
          <div className="flex items-center gap-2 relative">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(homeData.profile.referralCode);
                notify(true, cx.copied);
              }}
              title={cx.copyCode}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-dashed border-teal/40 bg-white text-xs text-teal hover:border-teal"
            >
              <Copy className="w-3.5 h-3.5" />
              <span className="font-mono font-semibold" dir="ltr">
                {homeData.profile.referralCode}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowNotifs((v) => !v)}
              className="relative p-2 rounded-lg border border-slate-300 bg-white text-ink hover:border-teal"
              aria-label={cx.notifications}
              aria-expanded={showNotifs}
            >
              <Bell className="w-4 h-4" />
              {unreadNotifs > 0 && (
                <span className="absolute -top-1.5 -end-1.5 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-saffron text-ink text-[10px] font-bold tabular-nums">
                  {unreadNotifs}
                </span>
              )}
            </button>
            {showNotifs && (
              <div className="absolute top-12 end-0 w-80 max-w-[calc(100vw-2rem)] rounded-lg bg-white border border-slate-200 shadow-[0_16px_40px_-12px_rgba(10,58,53,0.25)] p-4 z-50 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-ink">{cx.notifications}</span>
                  {unreadNotifs > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest('/notifications/read-all', { method: 'POST', tokenKey: 'qf_v2_user' });
                        setUnreadNotifs(0);
                        setNotifications((list) => list.map((n) => ({ ...n, readAt: n.readAt || new Date().toISOString() })));
                      }}
                      className="text-xs font-medium text-teal hover:underline"
                    >
                      {cx.markAll}
                    </button>
                  )}
                </div>
                {notifications.length === 0 ? (
                  <p className="text-sm text-slate-500 py-3 text-center">{cx.noNotifs}</p>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <div key={n.id} className="py-2.5 text-sm flex gap-2.5">
                        <span aria-hidden="true" className={`mt-2 w-1.5 h-1.5 rounded-full shrink-0 ${n.readAt ? 'bg-transparent' : 'bg-saffron'}`} />
                        <div className={n.readAt ? 'text-slate-500' : ''}>
                          <div className="font-medium text-ink">{n.title}</div>
                          <div className="text-slate-600 text-xs mt-0.5 leading-relaxed">{n.body}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={cycleLang}
              aria-label={cx.switchLang}
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-ink text-xs font-medium hover:border-teal"
            >
              <Globe className="w-3.5 h-3.5" />
              <span dir="ltr">{lang.toUpperCase()}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              aria-label={t.logout}
              className="lg:hidden p-2 rounded-lg border border-slate-300 bg-white text-slate-600"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Mobile nav */}
        <nav className="lg:hidden bg-paper border-b border-slate-200 px-3 py-2 flex gap-1.5 overflow-x-auto" aria-label="Main">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setSection(item.key)}
              aria-current={section === item.key ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap ${
                section === item.key ? 'bg-ink text-white' : 'bg-white border border-slate-200 text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {toast && (
          <div className="px-4 sm:px-6 pt-4" role="status">
            <div
              className={`max-w-6xl mx-auto rounded-lg px-4 py-3 text-sm border ${
                toast.ok ? 'bg-mint text-ink border-mint-line' : 'bg-coral-soft text-coral border-coral/30'
              }`}
            >
              {toast.msg}
            </div>
          </div>
        )}

        <main className="p-4 sm:p-6 max-w-6xl w-full mx-auto space-y-6">
          {section === 'home' && (
            <>
              {/* Wallet flow hero: the one bold element */}
              <section className="on-ink relative overflow-hidden rounded-2xl bg-ink text-white">
                <div className="relative p-6 sm:p-8">
                  <div className="flex flex-wrap items-end justify-between gap-6">
                    <div>
                      <div className="text-sm text-mint-line/80">{cx.yourAvailable}</div>
                      <div className="type-expanded text-4xl sm:text-6xl font-semibold mt-2 leading-none">{w.availableDisplayFormatted}</div>
                      <div className="text-xs text-white/50 mt-3 tabular-nums" dir="ltr">
                        ≈ ${(w.availableMinor / 100).toFixed(2)} USD
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setSection('withdrawals')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-saffron text-ink font-semibold text-sm hover:bg-saffron-soft transition-colors"
                      >
                        <Banknote className="w-4 h-4" />
                        {cx.withdraw}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSection('earn')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-white/25 text-white font-medium text-sm hover:bg-white/10 transition-colors"
                      >
                        <Compass className="w-4 h-4" />
                        {cx.startTask}
                      </button>
                    </div>
                  </div>

                  <div className="mt-8">
                    <div className="text-sm font-medium text-white/80 mb-3">{cx.flowTitle}</div>
                    <div
                      className="flex h-3 w-full overflow-hidden rounded-full bg-white/10 gap-[2px]"
                      role="img"
                      aria-label={`${t.pending}: ${w.pendingDisplayFormatted}, ${t.available}: ${w.availableDisplayFormatted}, ${t.reversed}: ${w.reversedDisplayFormatted}`}
                    >
                      {hasMoney && (
                        <>
                          <span className="h-full bg-saffron animate-flow-in" style={{ width: pct(w.pendingMinor), transformOrigin: barOrigin }} />
                          <span className="h-full bg-mint-bright animate-flow-in" style={{ width: pct(w.availableMinor), animationDelay: '120ms', transformOrigin: barOrigin }} />
                          <span className="h-full bg-coral animate-flow-in" style={{ width: pct(w.reversedMinor), animationDelay: '240ms', transformOrigin: barOrigin }} />
                        </>
                      )}
                    </div>
                    <dl className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6">
                      {[
                        { dot: 'bg-saffron', label: t.pending, val: w.pendingDisplayFormatted, hint: cx.pendingHint },
                        { dot: 'bg-mint-bright', label: t.available, val: w.availableDisplayFormatted, hint: null },
                        { dot: 'bg-coral', label: t.reversed, val: w.reversedDisplayFormatted, hint: cx.reversedHint },
                      ].map((seg) => (
                        <div key={seg.label}>
                          <dt className="flex items-center gap-2 text-xs text-white/70">
                            <span aria-hidden="true" className={`w-2 h-2 rounded-full ${seg.dot}`} />
                            {seg.label}
                          </dt>
                          <dd className="mt-1 text-lg font-semibold tabular-nums">{seg.val}</dd>
                          {seg.hint && <dd className="text-xs text-white/45 mt-0.5">{seg.hint}</dd>}
                        </div>
                      ))}
                    </dl>
                    {!hasMoney && <p className="mt-5 text-sm text-white/70 max-w-xl">{cx.noEarnings}</p>}
                  </div>
                </div>
              </section>

              {/* Earnings by source + counters, one strip */}
              <section className="rounded-2xl bg-white border border-slate-200">
                <h2 className="px-5 pt-4 text-sm font-semibold text-ink">{cx.earningsBy}</h2>
                <div className="grid grid-cols-2 md:grid-cols-6 pb-1">
                  {[
                    { label: t.productEarnings, val: fmtMinor(homeData.kpis.productEarningsMinor) },
                    { label: t.serviceEarnings, val: fmtMinor(homeData.kpis.serviceEarningsMinor) },
                    { label: t.cpaEarnings, val: fmtMinor(homeData.kpis.cpaEarningsMinor) },
                    { label: t.orders, val: homeData.kpis.ordersCount.toLocaleString() },
                    { label: t.referrals, val: homeData.kpis.referralsCount.toLocaleString() },
                    { label: t.points, val: homeData.wallet.pointsBalance.toLocaleString() },
                  ].map((k) => (
                    <div key={k.label} className="px-5 py-4 md:[&:not(:first-child)]:border-s border-slate-200">
                      <div className="text-xs text-slate-500">{k.label}</div>
                      <div className="text-lg font-semibold text-ink mt-1 tabular-nums">{k.val}</div>
                    </div>
                  ))}
                </div>
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                {/* Products to promote */}
                {homeData.recommendedProducts && homeData.recommendedProducts.length > 0 && (
                  <section className="min-w-0 lg:col-span-3 rounded-2xl bg-white border border-slate-200 p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="font-semibold text-base text-ink">{cx.promote}</h2>
                      <button type="button" onClick={() => setSection('products')} className="text-sm font-medium text-teal hover:underline">
                        {cx.seeAll}
                      </button>
                    </div>
                    <ul className="divide-y divide-slate-100">
                      {homeData.recommendedProducts.map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            onClick={() => setSection(p.productType === 'digital' ? 'digital' : 'products')}
                            className="w-full text-start flex items-center gap-4 py-3 group"
                          >
                            <span
                              aria-hidden="true"
                              className={`w-10 h-10 shrink-0 rounded-lg grid place-items-center ${
                                p.productType === 'digital' ? 'bg-mint text-teal' : 'bg-saffron-soft text-saffron-deep'
                              }`}
                            >
                              {p.productType === 'digital' ? <Package className="w-5 h-5" /> : <ShoppingBag className="w-5 h-5" />}
                            </span>
                            <span className="flex-1 min-w-0">
                              <span className="block font-medium text-sm text-ink truncate group-hover:text-teal">
                                {lang === 'ar' ? p.titleAr : lang === 'fr' ? p.titleFr : p.titleEn}
                              </span>
                              <span className="block text-xs text-slate-500 mt-0.5">
                                {p.productType === 'digital' ? cx.digital : cx.cod} · {cx.price} {fmtMinor(p.sellingPriceMinor)}
                              </span>
                            </span>
                            <span className="text-end shrink-0">
                              <span className="block text-[11px] text-slate-500">{cx.youEarn}</span>
                              <span className="block font-semibold text-sm text-teal tabular-nums">+{fmtMinor(p.sellerCommissionMinor)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Recent transactions */}
                <section
                  className={`${homeData.recommendedProducts && homeData.recommendedProducts.length > 0 ? 'lg:col-span-2' : 'lg:col-span-5'} min-w-0 rounded-2xl bg-white border border-slate-200 p-5`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="font-semibold text-base text-ink">{t.recentTx}</h2>
                    <button type="button" onClick={() => setSection('transactions')} className="text-sm font-medium text-teal hover:underline">
                      {cx.seeAll}
                    </button>
                  </div>
                  {homeData.recentTransactions.length === 0 ? (
                    <div className="py-8 text-center">
                      <FileText className="w-6 h-6 text-slate-300 mx-auto" />
                      <p className="text-sm text-slate-500 mt-2">{t.noTx}</p>
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {homeData.recentTransactions.map((tx) => (
                        <li key={tx.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                          <div className="min-w-0">
                            <div className="font-medium text-ink truncate">{tx.description}</div>
                            <div className="text-xs text-slate-500">{new Date(tx.createdAt).toLocaleDateString()}</div>
                          </div>
                          <div
                            className={`text-end tabular-nums font-semibold shrink-0 ${
                              tx.status === 'reversed' ? 'text-coral' : tx.status === 'pending' ? 'text-saffron-deep' : 'text-teal'
                            }`}
                          >
                            {fmtMinor(tx.amountMinor)}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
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
            <div className="space-y-5">
              <h1 className="text-2xl font-semibold text-ink">{t.nav.wallet}</h1>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { title: t.available, val: homeData.wallet.availableDisplayFormatted, tone: 'on-ink bg-ink text-white', dot: 'bg-mint-bright' },
                  { title: t.pending, val: homeData.wallet.pendingDisplayFormatted, tone: 'bg-white border border-slate-200 text-ink', dot: 'bg-saffron' },
                  { title: t.reversed, val: homeData.wallet.reversedDisplayFormatted, tone: 'bg-white border border-slate-200 text-ink', dot: 'bg-coral' },
                  { title: t.points, val: homeData.wallet.pointsBalance.toLocaleString(), tone: 'bg-mint border border-mint-line text-ink', dot: 'bg-teal' },
                ].map((card, i) => (
                  <div key={card.title} className={`rounded-2xl p-5 ${card.tone}`}>
                    <div className="flex items-center gap-2 text-sm opacity-80">
                      <span aria-hidden="true" className={`w-2 h-2 rounded-full ${card.dot}`} />
                      {card.title}
                    </div>
                    <div className={`${i === 0 ? 'type-expanded text-3xl' : 'text-2xl'} font-semibold mt-3 tabular-nums`}>{card.val}</div>
                  </div>
                ))}
              </div>
              <p className="text-sm text-slate-600 border-s-2 border-saffron ps-3 max-w-2xl">{cx.trust}</p>
            </div>
          )}

          {section === 'transactions' && (
            <div className="rounded-2xl bg-white border border-slate-200 p-5">
              <h1 className="text-xl font-semibold text-[#0A3A35] mb-4">{t.nav.transactions}</h1>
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
                          <td className="py-3 font-semibold text-[#0A3A35]">{tx.description}</td>
                          <td className="py-3 font-mono text-xs text-slate-500">{tx.txType}</td>
                          <td className="py-3">
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#E4F3EC] text-[#0F6B5F]">
                              {tx.status}
                            </span>
                          </td>
                          <td className="py-3 text-end font-semibold tabular-nums">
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
              <h1 className="text-xl font-semibold text-[#0A3A35]">{t.nav.profile}</h1>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold mb-1">{t.fullName}</label>
                  <input
                    type="text"
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">{t.languageLabel}</label>
                  <select
                    value={lang}
                    onChange={(e) => setLang(e.target.value as LanguageCode)}
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm"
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
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm"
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
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm"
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
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm"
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
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm font-mono"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-6 py-2.5 rounded-lg bg-[#0F6B5F] hover:bg-[#0B574D] text-white font-bold text-sm"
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
