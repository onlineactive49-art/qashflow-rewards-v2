'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  CheckCircle2,
  Globe,
  Lock,
  Package,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import type { CountryDto, CurrencyDto, LanguageCode } from '@qashflow/shared';
import { apiRequest, newIdempotencyKey } from '@/lib/api';

interface StorefrontPayload {
  kind: 'physical' | 'digital' | 'service';
  affiliateLink: {
    id: string;
    code: string;
    marketerName: string;
    customHeadline: string | null;
    clicksCount: number;
  };
  geo: {
    country: CountryDto;
    currency: CurrencyDto;
  };
  item: {
    id: string;
    sku?: string;
    slug: string;
    supplierName: string;
    titleAr: string;
    titleEn: string;
    titleFr: string;
    descriptionAr: string;
    descriptionEn: string;
    descriptionFr: string;
    specs?: Record<string, unknown>;
    sellingPriceMinor: number;
    sellingPriceFormatted: string;
    shippingMinor?: number;
    shippingFormatted?: string;
    totalEstimatedFormatted?: string;
    stockQuantity?: number | null;
    availableCountries?: string[];
    codAllowed?: boolean;
    refundWindowDays?: number;
    digitalCategory?: string | null;
    deliveryTimeHours?: number;
    briefSchema?: Array<{ field: string; labelAr?: string; required?: boolean }>;
  };
}

export default function AffiliateStorefrontPage() {
  const params = useParams<{ affCode: string; slug: string }>();
  const affCode = params?.affCode || '';
  const slug = params?.slug || '';

  const [lang, setLang] = useState<LanguageCode>('ar');
  const [countryCode, setCountryCode] = useState<string>('');
  const [countries, setCountries] = useState<CountryDto[]>([]);
  const [data, setData] = useState<StorefrontPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Checkout form state
  const [quantity, setQuantity] = useState(1);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerCity, setCustomerCity] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [briefNotes, setBriefNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<{
    orderNumber: string;
    orderType: string;
    paymentMethod: string;
    paymentStatus: string;
    orderStatus: string;
  } | null>(null);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    if (!affCode || !slug) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ lang, ...(countryCode ? { country: countryCode } : {}) });
    Promise.all([
      apiRequest<StorefrontPayload>(`/storefront/${encodeURIComponent(affCode)}/${encodeURIComponent(slug)}?${qs.toString()}`),
      apiRequest<CountryDto[]>('/geo/countries'),
    ])
      .then(([sf, cs]) => {
        if (cancelled) return;
        setData(sf.data);
        setCountries(cs.data);
        if (!countryCode) {
          const allowed = sf.data.item.availableCountries;
          const defaultCode = sf.data.geo.country.code;
          setCountryCode(allowed && allowed.length > 0 && !allowed.includes(defaultCode) ? allowed[0] : defaultCode);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Storefront unavailable');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [affCode, slug, lang, countryCode]);

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    setSubmitting(true);
    setError(null);
    try {
      const idemKey = newIdempotencyKey('sf_ord');
      if (data.kind === 'physical') {
        const res = await apiRequest<{
          orderNumber: string;
          orderType: string;
          paymentMethod: string;
          paymentStatus: string;
          orderStatus: string;
        }>('/orders/physical', {
          method: 'POST',
          idempotencyKey: idemKey,
          body: {
            productId: data.item.id,
            quantity,
            countryCode: countryCode || data.geo.country.code,
            customerName,
            customerPhone,
            ...(customerEmail.trim() ? { customerEmail: customerEmail.trim() } : {}),
            customerCity,
            customerAddress,
            affiliateLinkCode: data.affiliateLink.code,
          },
        });
        setCreatedOrder(res.data);
      } else if (data.kind === 'digital') {
        const res = await apiRequest<{
          orderNumber: string;
          orderType: string;
          paymentMethod: string;
          paymentStatus: string;
          orderStatus: string;
        }>('/orders/digital/checkout', {
          method: 'POST',
          idempotencyKey: idemKey,
          body: {
            productId: data.item.id,
            countryCode: countryCode || data.geo.country.code,
            customerName,
            customerPhone,
            customerEmail,
            affiliateLinkCode: data.affiliateLink.code,
          },
        });
        setCreatedOrder(res.data);
      } else {
        const res = await apiRequest<{
          orderNumber: string;
          orderType: string;
          paymentMethod: string;
          paymentStatus: string;
          orderStatus: string;
        }>('/orders/services/checkout', {
          method: 'POST',
          idempotencyKey: idemKey,
          body: {
            serviceId: data.item.id,
            countryCode: countryCode || data.geo.country.code,
            customerName,
            customerPhone,
            customerEmail,
            serviceBrief: { details: briefNotes },
            affiliateLinkCode: data.affiliateLink.code,
          },
        });
        setCreatedOrder(res.data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-[#0F2854] font-bold">
        QashFlow Storefront...
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-6 text-center space-y-4">
        <div className="text-xl font-extrabold text-[#0F2854]">
          {lang === 'ar' ? 'الصفحة غير متوفرة حالياً' : 'Storefront Not Found'}
        </div>
        <p className="text-sm text-slate-600">{error}</p>
        <Link href="/" className="px-5 py-2.5 rounded-xl bg-[#0F2854] text-white text-sm font-bold">
          {lang === 'ar' ? 'العودة إلى QashFlow Rewards' : 'Back to QashFlow Rewards'}
        </Link>
      </div>
    );
  }

  if (!data) return null;

  const title = lang === 'ar' ? data.item.titleAr : lang === 'fr' ? data.item.titleFr : data.item.titleEn;
  const desc = lang === 'ar' ? data.item.descriptionAr : lang === 'fr' ? data.item.descriptionFr : data.item.descriptionEn;
  const selectableCountries =
    data.kind === 'physical' && data.item.availableCountries?.length
      ? countries.filter((c) => data.item.availableCountries!.includes(c.code))
      : countries;

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#0F2854] text-white flex items-center justify-center font-extrabold">
            Q
          </div>
          <div>
            <div className="font-extrabold text-[#0F2854] text-sm sm:text-base">QashFlow Storefront</div>
            <div className="text-[11px] text-slate-500">
              {lang === 'ar' ? 'بواسطة المسوّق المعتمد:' : 'Verified Partner:'} {data.affiliateLink.marketerName}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={countryCode || data.geo.country.code}
            onChange={(e) => setCountryCode(e.target.value)}
            className="rounded-xl border border-[#BDE8F5] bg-[#EBF7FC] text-[#1C4D8D] text-xs font-bold px-3 py-2"
          >
            {selectableCountries.map((c) => (
              <option key={c.code} value={c.code}>
                {lang === 'ar' ? c.nameAr : c.nameEn} ({c.defaultCurrencyCode})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setLang(lang === 'ar' ? 'fr' : lang === 'fr' ? 'en' : 'ar')}
            className="inline-flex items-center gap-1 rounded-xl bg-[#1C4D8D] text-white px-3 py-2 text-xs font-bold"
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{lang.toUpperCase()}</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-4 sm:p-8 grid lg:grid-cols-12 gap-6 items-start">
        {/* Product / Service Details */}
        <section className="lg:col-span-7 rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 space-y-5 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EBF7FC] text-[#1C4D8D] text-xs font-extrabold">
              {data.kind === 'physical' ? (
                <ShoppingBag className="w-3.5 h-3.5" />
              ) : (
                <Package className="w-3.5 h-3.5" />
              )}
              <span>
                {data.kind === 'physical'
                  ? lang === 'ar'
                    ? 'منتج ملموس · الدفع عند الاستلام (COD)'
                    : 'Physical Product · Cash on Delivery'
                  : data.kind === 'digital'
                    ? lang === 'ar'
                      ? 'منتج رقمي · تسليم محمي بعد تأكيد الدفع'
                      : 'Digital Product · Secure Post-Payment Delivery'
                    : lang === 'ar'
                      ? 'خدمة رقمية معتمدة'
                      : 'Verified Digital Service'}
              </span>
            </span>
            <span className="text-xs font-semibold text-slate-500">{data.item.supplierName}</span>
          </div>

          {data.affiliateLink.customHeadline && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-bold text-amber-900">
              {data.affiliateLink.customHeadline}
            </div>
          )}

          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#0F2854] leading-snug">{title}</h1>
          <p className="text-sm text-slate-600 leading-relaxed">{desc}</p>

          <div className="rounded-2xl bg-[#0F2854] text-white p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs text-[#BDE8F5]">{lang === 'ar' ? 'السعر الإجمالي' : 'Price'}</div>
              <div className="text-3xl font-extrabold mt-1 tabular-nums">{data.item.sellingPriceFormatted}</div>
            </div>
            {data.kind === 'physical' && (
              <div className="text-xs text-[#BDE8F5] space-y-1">
                <div className="flex items-center gap-1.5">
                  <Truck className="w-4 h-4" />
                  <span>
                    {lang === 'ar' ? 'الشحن التقديري:' : 'Est. Shipping:'} {data.item.shippingFormatted}
                  </span>
                </div>
                <div>
                  {lang === 'ar' ? 'المخزون المتاح:' : 'In Stock:'} {data.item.stockQuantity ?? 0}
                </div>
              </div>
            )}
            {data.kind === 'service' && data.item.deliveryTimeHours && (
              <div className="text-xs text-[#BDE8F5]">
                {lang === 'ar' ? 'مدة التنفيذ:' : 'Delivery:'} {data.item.deliveryTimeHours}h
              </div>
            )}
          </div>

          {data.item.specs && Object.keys(data.item.specs).length > 0 && (
            <div className="space-y-2">
              <h2 className="font-extrabold text-sm text-[#0F2854]">
                {lang === 'ar' ? 'المواصفات التقنية' : 'Specifications'}
              </h2>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {Object.entries(data.item.specs).map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs flex justify-between">
                    <span className="text-slate-500 font-semibold">{k}</span>
                    <span className="font-extrabold text-[#0F2854]">{String(v)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {lang === 'ar'
                ? 'طلبك مسجّل وموثّق عبر منصة QashFlow Rewards مع رقم تتبع فوري.'
                : 'Your order is protected and tracked end-to-end via QashFlow Rewards.'}
            </span>
          </div>
        </section>

        {/* Order Checkout Card */}
        <section className="lg:col-span-5 rounded-3xl bg-white border border-slate-200 p-6 sm:p-7 shadow-sm space-y-4">
          {createdOrder ? (
            <div className="text-center py-4 space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h2 className="text-xl font-extrabold text-[#0F2854]">
                {lang === 'ar' ? 'تم استلام طلبك بنجاح!' : 'Order Placed Successfully!'}
              </h2>
              <div className="rounded-2xl bg-[#EBF7FC] border border-[#BDE8F5] p-4 space-y-1">
                <div className="text-xs text-[#1C4D8D] font-bold">
                  {lang === 'ar' ? 'رقم تتبع الطلب' : 'Order Tracking Number'}
                </div>
                <div className="text-2xl font-mono font-extrabold text-[#0F2854]" dir="ltr">
                  {createdOrder.orderNumber}
                </div>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {createdOrder.orderType === 'physical'
                  ? lang === 'ar'
                    ? 'سيتم تأكيد طلبك وشحنه مع الدفع نقداً عند الاستلام. احتفظ برقم الطلب لمتابعة الشحنة.'
                    : 'Your COD order is pending confirmation & dispatch. Keep your tracking number.'
                  : lang === 'ar'
                    ? 'الطلب الرقمي بانتظار تأكيد الدفع الإلكتروني، وبعدها يتم تفعيل رابط التحميل المحمي أو بدء التنفيذ فوراً.'
                    : 'Payment verification is required before digital delivery or service start.'}
              </p>
              <button
                type="button"
                onClick={() => setCreatedOrder(null)}
                className="w-full py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-[#0F2854]"
              >
                {lang === 'ar' ? 'تقديم طلب آخر' : 'Place Another Order'}
              </button>
            </div>
          ) : (
            <>
              <h2 className="text-lg font-extrabold text-[#0F2854]">
                {data.kind === 'physical'
                  ? lang === 'ar'
                    ? 'اطلب الآن — الدفع عند الاستلام'
                    : 'Order Now — Cash on Delivery'
                  : lang === 'ar'
                    ? 'إتمام الطلب الإلكتروني'
                    : 'Complete Online Checkout'}
              </h2>

              {error && (
                <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 px-3.5 py-2.5 text-xs font-bold">
                  {error}
                </div>
              )}

              <form onSubmit={handleCheckout} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-bold mb-1">
                    {lang === 'ar' ? 'الاسم الكامل' : 'Full Name'}
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">
                    {lang === 'ar' ? 'رقم الهاتف' : 'Phone Number'}
                  </label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+216 ..."
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">
                    {lang === 'ar'
                      ? data.kind === 'physical'
                        ? 'البريد الإلكتروني (اختياري)'
                        : 'البريد الإلكتروني (مطلوب للتسليم)'
                      : 'Email Address'}
                  </label>
                  <input
                    type="email"
                    required={data.kind !== 'physical'}
                    dir="ltr"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                  />
                </div>

                {data.kind === 'physical' && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold mb-1">
                          {lang === 'ar' ? 'المدينة / الولاية' : 'City'}
                        </label>
                        <input
                          type="text"
                          required
                          value={customerCity}
                          onChange={(e) => setCustomerCity(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold mb-1">
                          {lang === 'ar' ? 'الكمية' : 'Qty'}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={quantity}
                          onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                          className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold mb-1">
                        {lang === 'ar' ? 'عنوان التوصيل بالتفصيل' : 'Delivery Address'}
                      </label>
                      <textarea
                        required
                        rows={2}
                        value={customerAddress}
                        onChange={(e) => setCustomerAddress(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                      />
                    </div>
                  </>
                )}

                {data.kind === 'service' && (
                  <div>
                    <label className="block text-xs font-bold mb-1">
                      {lang === 'ar' ? 'تفاصيل ومتطلبات الخدمة (Service Brief)' : 'Service Requirements'}
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={briefNotes}
                      onChange={(e) => setBriefNotes(e.target.value)}
                      placeholder={lang === 'ar' ? 'اذكر اسم المشروع، الرابط، والملاحظات المطلوبة...' : 'Describe your project...'}
                      className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm"
                    />
                  </div>
                )}

                {data.kind !== 'physical' && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex items-center gap-2 text-[11px] text-slate-600">
                    <Lock className="w-4 h-4 text-[#1C4D8D] shrink-0" />
                    <span>
                      {lang === 'ar'
                        ? 'يتطلب هذا الطلب دفعاً إلكترونياً مؤكداً قبل التسليم (لا يدعم الدفع عند الاستلام).'
                        : 'Prepaid online verification is required before digital delivery.'}
                    </span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 rounded-xl bg-[#0F2854] hover:bg-[#1C4D8D] text-white font-extrabold text-sm transition-colors disabled:opacity-50"
                >
                  {submitting
                    ? '...'
                    : data.kind === 'physical'
                      ? lang === 'ar'
                        ? 'تأكيد الطلب (الدفع عند الاستلام)'
                        : 'Confirm COD Order'
                      : lang === 'ar'
                        ? 'إنشاء طلب الدفع الإلكتروني'
                        : 'Create Checkout Order'}
                </button>
              </form>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
