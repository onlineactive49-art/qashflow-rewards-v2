'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Package,
  Search,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import type { CurrencyDto, LanguageCode } from '@qashflow/shared';
import { convertUsdMinorToDisplay } from '@qashflow/shared';
import { apiRequest, newIdempotencyKey } from '@/lib/api';

interface ProductItem {
  id: string;
  sku: string;
  slug: string;
  supplierName: string;
  categoryNameAr: string;
  categoryNameEn: string;
  productType: 'physical' | 'digital';
  titleAr: string;
  titleEn: string;
  titleFr: string;
  descriptionAr: string;
  descriptionEn: string;
  sellingPriceMinor: number;
  sellingPriceFormatted: string;
  sellerCommissionMinor: number;
  sellerCommissionFormatted: string;
  stockQuantity: number | null;
  availableCountries: string[];
  codAllowed: boolean;
  digitalCategory: string | null;
  deliveryMode: string | null;
}

interface ServiceItem {
  id: string;
  slug: string;
  supplierName: string;
  categoryNameAr: string;
  categoryNameEn: string;
  titleAr: string;
  titleEn: string;
  titleFr: string;
  descriptionAr: string;
  descriptionEn: string;
  sellingPriceMinor: number;
  sellingPriceFormatted: string;
  affiliateCommissionMinor: number;
  affiliateCommissionFormatted: string;
  deliveryTimeHours: number;
}

interface AffiliateLinkRow {
  id: string;
  code: string;
  targetType: string;
  itemKind: string;
  targetSlug: string;
  targetTitleAr: string;
  targetTitleEn: string;
  sellingPriceMinor: number;
  commissionMinor: number;
  clicksCount: number;
  ordersCount: number;
  conversionRatePct: number;
  storefrontPath: string;
  createdAt: string;
}

interface MarketerOrderRow {
  id: string;
  orderNumber: string;
  orderType: string;
  countryCode: string;
  totalMinor: number;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  customerName: string;
  customerCity: string | null;
  itemTitle: string | null;
  quantity: number;
  expectedCommissionMinor: number;
  commissionStatus: string;
  commissionAmountMinor: number;
  shipment: { carrierName: string; trackingNumber: string; shipmentStatus: string } | null;
  createdAt: string;
}

interface MarketerStats {
  linksCount: number;
  totalClicks: number;
  totalOrders: number;
  deliveredOrders: number;
  returnedOrders: number;
  conversionRatePct: number;
  pendingCommissionsMinor: number;
  availableCommissionsMinor: number;
  reversedCommissionsMinor: number;
}

export function UserCommerceSections(props: {
  section: 'products' | 'digital' | 'services' | 'affiliate';
  lang: LanguageCode;
  countryCode: string;
  currency: CurrencyDto;
  notify: (ok: boolean, msg: string) => void;
  onOrderCreated: () => void;
}) {
  const { section, lang, countryCode, currency, notify, onOrderCreated } = props;
  const [physical, setPhysical] = useState<ProductItem[]>([]);
  const [digital, setDigital] = useState<ProductItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [links, setLinks] = useState<AffiliateLinkRow[]>([]);
  const [orders, setOrders] = useState<MarketerOrderRow[]>([]);
  const [stats, setStats] = useState<MarketerStats | null>(null);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Quick Marketer COD Order Modal State
  const [codProduct, setCodProduct] = useState<ProductItem | null>(null);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custCity, setCustCity] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custQty, setCustQty] = useState(1);

  // Public order tracker
  const [trackCode, setTrackCode] = useState('');
  const [trackResult, setTrackResult] = useState<Record<string, unknown> | null>(null);

  const fmt = (minor: number) => convertUsdMinorToDisplay(minor, currency, lang).formatted;

  const loadSection = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ country: countryCode, currency: currency.code, lang });
      if (search.trim()) qs.set('q', search.trim());

      if (section === 'products') {
        const res = await apiRequest<ProductItem[]>(`/catalog/physical?${qs.toString()}`);
        setPhysical(res.data);
      } else if (section === 'digital') {
        const res = await apiRequest<ProductItem[]>(`/catalog/digital?${qs.toString()}`);
        setDigital(res.data);
      } else if (section === 'services') {
        const res = await apiRequest<ServiceItem[]>(`/catalog/services?${qs.toString()}`);
        setServices(res.data);
      } else if (section === 'affiliate') {
        const [ls, os, st] = await Promise.all([
          apiRequest<AffiliateLinkRow[]>('/affiliate/links', { tokenKey: 'qf_v2_user' }),
          apiRequest<MarketerOrderRow[]>('/orders', { tokenKey: 'qf_v2_user' }),
          apiRequest<MarketerStats>('/affiliate/stats', { tokenKey: 'qf_v2_user' }),
        ]);
        setLinks(ls.data);
        setOrders(os.data);
        setStats(st.data);
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load catalog');
    }
  }, [section, countryCode, currency.code, lang, search, notify]);

  useEffect(() => {
    void loadSection();
  }, [loadSection]);

  async function generateLink(targetType: 'product' | 'service', targetId: string) {
    setBusyId(targetId);
    try {
      const res = await apiRequest<{ storefrontPath: string; code: string }>('/affiliate/links', {
        method: 'POST',
        tokenKey: 'qf_v2_user',
        body: targetType === 'product' ? { targetType, productId: targetId } : { targetType, serviceId: targetId },
      });
      const fullUrl = `${window.location.origin}${res.data.storefrontPath}`;
      navigator.clipboard?.writeText(fullUrl).catch(() => {});
      notify(
        true,
        lang === 'ar'
          ? `تم إنشاء ونسخ رابط التسويق: ${res.data.storefrontPath}`
          : `Affiliate link ready & copied: ${res.data.storefrontPath}`
      );
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Link creation failed');
    } finally {
      setBusyId(null);
    }
  }

  async function submitMarketerCodOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!codProduct) return;
    setBusyId(codProduct.id);
    try {
      const res = await apiRequest<{ orderNumber: string }>('/orders/physical', {
        method: 'POST',
        tokenKey: 'qf_v2_user',
        idempotencyKey: newIdempotencyKey('mk_cod'),
        body: {
          productId: codProduct.id,
          quantity: custQty,
          countryCode,
          customerName: custName,
          customerPhone: custPhone,
          customerCity: custCity,
          customerAddress: custAddress,
          asMarketerForCustomer: true,
        },
      });
      notify(
        true,
        lang === 'ar'
          ? `تم تسجيل طلب العميل بنجاح برقم ${res.data.orderNumber} (العمولة تُضاف بعد تأكيد التسليم)`
          : `Customer COD order ${res.data.orderNumber} recorded (commission credits after delivery)`
      );
      setCodProduct(null);
      setCustName('');
      setCustPhone('');
      setCustCity('');
      setCustAddress('');
      setCustQty(1);
      onOrderCreated();
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'COD order failed');
    } finally {
      setBusyId(null);
    }
  }

  async function handleTrackLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!trackCode.trim()) return;
    try {
      const res = await apiRequest<Record<string, unknown>>(`/orders/track/${encodeURIComponent(trackCode.trim())}`);
      setTrackResult(res.data);
    } catch (err) {
      setTrackResult(null);
      notify(false, err instanceof Error ? err.message : 'Order not found');
    }
  }

  if (section === 'products') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-[#0F2854]">
              {lang === 'ar' ? 'سوق المنتجات الملموسة (COD)' : 'Physical Products Affiliate Marketplace'}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {lang === 'ar'
                ? 'أنشئ رابطك التسويقي وصفحة البيع الخاصة بك أو سجّل طلبات العملاء مباشرة — تُحتسب عمولتك فور تأكيد التسليم.'
                : 'Generate your personal sales landing page or log COD customer orders — commission credits upon verified delivery.'}
            </p>
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute top-3 start-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={lang === 'ar' ? 'ابحث في المنتجات...' : 'Search products...'}
              className="rounded-xl border border-slate-200 bg-white ps-9 pe-3 py-2 text-xs w-56"
            />
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          {physical.map((p) => (
            <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#EBF7FC] text-[#1C4D8D] font-bold">
                    {lang === 'ar' ? p.categoryNameAr : p.categoryNameEn}
                  </span>
                  <span className="font-mono text-slate-500">
                    {lang === 'ar' ? `المخزون: ${p.stockQuantity ?? 0}` : `Stock: ${p.stockQuantity ?? 0}`}
                  </span>
                </div>
                <h2 className="font-extrabold text-base text-[#0F2854]">
                  {lang === 'ar' ? p.titleAr : lang === 'fr' ? p.titleFr : p.titleEn}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'ar' ? p.descriptionAr : p.descriptionEn}
                </p>
              </div>
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">{lang === 'ar' ? 'سعر البيع' : 'Selling Price'}</div>
                    <div className="font-extrabold text-[#0F2854] tabular-nums">{p.sellingPriceFormatted}</div>
                  </div>
                  <div className="rounded-xl bg-emerald-50 p-3">
                    <div className="text-[11px] text-emerald-700 font-bold">{lang === 'ar' ? 'عمولتك الصافية' : 'Your Commission'}</div>
                    <div className="font-extrabold text-emerald-800 tabular-nums">{p.sellerCommissionFormatted}</div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => generateLink('product', p.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white text-xs font-bold"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'إنشاء رابط و صفحة بيع' : 'Create Sales Link'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCodProduct(p)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#EBF7FC] hover:bg-[#BDE8F5] text-[#0F2854] text-xs font-bold"
                  >
                    <ShoppingBag className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'تسجيل طلب عميل COD' : 'Submit COD Order'}</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Marketer Customer COD Order Drawer/Modal */}
        {codProduct && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <form
              onSubmit={submitMarketerCodOrder}
              className="w-full max-w-md rounded-3xl bg-white p-6 space-y-3.5 shadow-2xl"
            >
              <h3 className="font-extrabold text-lg text-[#0F2854]">
                {lang === 'ar' ? 'تسجيل طلب عميل (الدفع عند الاستلام)' : 'Submit Customer COD Order'}
              </h3>
              <div className="text-xs text-[#1C4D8D] font-bold bg-[#EBF7FC] rounded-xl px-3 py-2">
                {lang === 'ar' ? codProduct.titleAr : codProduct.titleEn} · {codProduct.sellingPriceFormatted}
              </div>
              <input
                type="text"
                required
                placeholder={lang === 'ar' ? 'اسم العميل الكامل' : 'Customer Full Name'}
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="tel"
                  required
                  dir="ltr"
                  placeholder="+216 ..."
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                />
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={custQty}
                  onChange={(e) => setCustQty(Math.max(1, Number(e.target.value)))}
                  className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono"
                />
              </div>
              <input
                type="text"
                required
                placeholder={lang === 'ar' ? 'المدينة / الولاية' : 'City'}
                value={custCity}
                onChange={(e) => setCustCity(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
              />
              <textarea
                required
                rows={2}
                placeholder={lang === 'ar' ? 'عنوان التوصيل بالتفصيل' : 'Delivery Address'}
                value={custAddress}
                onChange={(e) => setCustAddress(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
              />
              <div className="flex gap-2 pt-2">
                <button
                  type="submit"
                  disabled={busyId === codProduct.id}
                  className="flex-1 py-2.5 rounded-xl bg-[#0F2854] text-white text-xs font-extrabold"
                >
                  {lang === 'ar' ? 'تأكيد تسجيل الطلب' : 'Submit COD Order'}
                </button>
                <button
                  type="button"
                  onClick={() => setCodProduct(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold"
                >
                  {lang === 'ar' ? 'إلغاء' : 'Cancel'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  if (section === 'digital') {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-extrabold text-[#0F2854]">
            {lang === 'ar' ? 'السوق الرقمي للتسويق بالعمولة' : 'Digital Products Marketplace'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'ar'
              ? 'كتب إلكترونية، قوالب، دورات ورخص برمجية — التسليم تلقائي ومحمي بتوقيع رقمي بعد تأكيد الدفع الإلكتروني.'
              : 'E-books, templates, courses & licenses — instant private vault delivery after verified online payment.'}
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          {digital.map((d) => (
            <div key={d.id} className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold">
                    {d.digitalCategory || 'digital'}
                  </span>
                  <span className="text-slate-500 font-semibold">{d.supplierName}</span>
                </div>
                <h2 className="font-extrabold text-base text-[#0F2854]">
                  {lang === 'ar' ? d.titleAr : lang === 'fr' ? d.titleFr : d.titleEn}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'ar' ? d.descriptionAr : d.descriptionEn}
                </p>
              </div>
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">{lang === 'ar' ? 'سعر البيع' : 'Price'}</div>
                    <div className="font-extrabold text-[#0F2854] tabular-nums">{d.sellingPriceFormatted}</div>
                  </div>
                  <div className="rounded-xl bg-emerald-50 p-3">
                    <div className="text-[11px] text-emerald-700 font-bold">{lang === 'ar' ? 'عمولتك' : 'Commission'}</div>
                    <div className="font-extrabold text-emerald-800 tabular-nums">{d.sellerCommissionFormatted}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === d.id}
                  onClick={() => generateLink('product', d.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white text-xs font-bold"
                >
                  <Package className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'إنشاء رابط تسويق المنتج الرقمي' : 'Generate Digital Affiliate Link'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (section === 'services') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-extrabold text-[#0F2854]">
              {lang === 'ar' ? 'سوق الخدمات الرقمية المشروعة' : 'Legitimate Digital Services Marketplace'}
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              {lang === 'ar'
                ? 'خدمات تصميم، برمجة، SEO وتسويق رقمي معتمدة 100% — يمنع عرض أي خدمات تفاعل وهمي أو مخالفة لسياسات المنصات.'
                : '100% compliance-approved design, web & SEO services — fake engagement services are strictly prohibited.'}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 text-xs font-bold border border-emerald-200">
            <ShieldCheck className="w-4 h-4" />
            <span>{lang === 'ar' ? 'خدمات معتمدة قانونياً' : 'Compliance Verified'}</span>
          </span>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          {services.map((s) => (
            <div key={s.id} className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#EBF7FC] text-[#1C4D8D] font-bold">
                    {lang === 'ar' ? s.categoryNameAr : s.categoryNameEn}
                  </span>
                  <span className="text-slate-500 font-semibold">
                    {lang === 'ar' ? `التنفيذ: ${s.deliveryTimeHours} ساعة` : `Delivery: ${s.deliveryTimeHours}h`}
                  </span>
                </div>
                <h2 className="font-extrabold text-base text-[#0F2854]">
                  {lang === 'ar' ? s.titleAr : lang === 'fr' ? s.titleFr : s.titleEn}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'ar' ? s.descriptionAr : s.descriptionEn}
                </p>
              </div>
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">{lang === 'ar' ? 'سعر الخدمة' : 'Service Price'}</div>
                    <div className="font-extrabold text-[#0F2854] tabular-nums">{s.sellingPriceFormatted}</div>
                  </div>
                  <div className="rounded-xl bg-emerald-50 p-3">
                    <div className="text-[11px] text-emerald-700 font-bold">{lang === 'ar' ? 'عمولتك' : 'Commission'}</div>
                    <div className="font-extrabold text-emerald-800 tabular-nums">{s.affiliateCommissionFormatted}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === s.id}
                  onClick={() => generateLink('service', s.id)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white text-xs font-bold"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'إنشاء رابط تسويق الخدمة' : 'Create Service Affiliate Link'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Affiliate Links, Marketer Stats & Order Tracking Tab
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold text-[#0F2854]">
        {lang === 'ar' ? 'روابط التسويق وتتبع الطلبات' : 'Affiliate Links & Order Tracking'}
      </h1>

      {stats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: lang === 'ar' ? 'إجمالي النقرات' : 'Total Clicks', val: String(stats.totalClicks) },
            { label: lang === 'ar' ? 'إجمالي الطلبات' : 'Total Orders', val: `${stats.totalOrders} (${stats.conversionRatePct}%)` },
            { label: lang === 'ar' ? 'العمولات المعلقة' : 'Pending Comm.', val: fmt(stats.pendingCommissionsMinor) },
            { label: lang === 'ar' ? 'العمولات المعتمدة' : 'Available Comm.', val: fmt(stats.availableCommissionsMinor) },
          ].map((k) => (
            <div key={k.label} className="rounded-2xl bg-white border border-slate-200 p-4">
              <div className="text-[11px] text-slate-500 font-semibold">{k.label}</div>
              <div className="text-lg font-extrabold text-[#0F2854] mt-1 tabular-nums">{k.val}</div>
            </div>
          ))}
        </div>
      )}

      {/* Affiliate Links Table */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
        <h2 className="font-extrabold text-base text-[#0F2854]">
          {lang === 'ar' ? 'روابط وصفحات البيع الخاصة بك' : 'Your Affiliate Links & Storefronts'}
        </h2>
        {links.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            {lang === 'ar'
              ? 'لم تقم بإنشاء أي رابط بعد. اختر منتجاً من السوق الملموس أو الرقمي لإنشاء رابطك الفريد.'
              : 'No affiliate links yet. Pick any product or service to generate your sales link.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 text-start">{lang === 'ar' ? 'المنتج / الخدمة' : 'Item'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الرابط' : 'Storefront'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'النقرات' : 'Clicks'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الطلبات' : 'Orders'}</th>
                  <th className="py-2 text-end">{lang === 'ar' ? 'إجراء' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {links.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 font-bold text-[#0F2854]">
                      {lang === 'ar' ? l.targetTitleAr : l.targetTitleEn}
                    </td>
                    <td className="py-2.5 font-mono text-[#1C4D8D]" dir="ltr">
                      {l.storefrontPath}
                    </td>
                    <td className="py-2.5 tabular-nums">{l.clicksCount}</td>
                    <td className="py-2.5 tabular-nums">{l.ordersCount}</td>
                    <td className="py-2.5 text-end">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(`${window.location.origin}${l.storefrontPath}`);
                            notify(true, l.storefrontPath);
                          }}
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <Link
                          href={l.storefrontPath}
                          className="p-1.5 rounded-lg bg-[#EBF7FC] text-[#1C4D8D] hover:bg-[#BDE8F5]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Marketer Orders & Shipment Tracking */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-extrabold text-base text-[#0F2854] flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#1C4D8D]" />
            <span>{lang === 'ar' ? 'سجل الطلبات وحالة الشحن والعمولات' : 'Orders, Shipments & Commissions'}</span>
          </h2>
          <form onSubmit={handleTrackLookup} className="flex gap-2">
            <input
              type="text"
              dir="ltr"
              placeholder="QF-2026-..."
              value={trackCode}
              onChange={(e) => setTrackCode(e.target.value)}
              className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-mono"
            />
            <button type="submit" className="px-3 py-1.5 rounded-xl bg-[#0F2854] text-white text-xs font-bold">
              {lang === 'ar' ? 'تتبع' : 'Track'}
            </button>
          </form>
        </div>

        {trackResult && (
          <div className="rounded-xl bg-[#EBF7FC] border border-[#BDE8F5] p-3 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-[#0F2854]">
              <CheckCircle2 className="w-4 h-4 text-[#1C4D8D]" />
              <span className="font-mono">{String(trackResult.orderNumber)}</span>
              <span>· {String(trackResult.orderStatus)}</span>
              <span>· {String(trackResult.paymentStatus)}</span>
            </div>
            <button
              type="button"
              onClick={() => setTrackResult(null)}
              className="text-[11px] text-slate-600 underline"
            >
              ×
            </button>
          </div>
        )}

        {orders.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            {lang === 'ar' ? 'لا توجد طلبات مسجلة بعد.' : 'No orders recorded yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 text-start">{lang === 'ar' ? 'رقم الطلب' : 'Order #'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'العميل والمنتج' : 'Customer & Item'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'حالة الطلب' : 'Order Status'}</th>
                  <th className="py-2 text-start">{lang === 'ar' ? 'الشحن' : 'Shipment'}</th>
                  <th className="py-2 text-end">{lang === 'ar' ? 'العمولة' : 'Commission'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2.5 font-mono font-bold text-[#0F2854]" dir="ltr">
                      {o.orderNumber}
                    </td>
                    <td className="py-2.5">
                      <div className="font-bold">{o.itemTitle || o.orderType}</div>
                      <div className="text-slate-500">
                        {o.customerName} {o.customerCity ? `· ${o.customerCity}` : ''} ({o.countryCode})
                      </div>
                    </td>
                    <td className="py-2.5">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 font-bold text-[#0F2854]">
                        {o.orderStatus}
                      </span>
                    </td>
                    <td className="py-2.5 font-mono text-[11px] text-slate-600">
                      {o.shipment ? `${o.shipment.carrierName} (${o.shipment.trackingNumber})` : '—'}
                    </td>
                    <td className="py-2.5 text-end">
                      <div className="font-extrabold text-emerald-700 tabular-nums">
                        {fmt(o.commissionAmountMinor || o.expectedCommissionMinor)}
                      </div>
                      <div className="text-[10px] text-slate-500">{o.commissionStatus}</div>
                    </td>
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
