'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import type { LanguageCode } from '@qashflow/shared';
import { apiRequest } from '@/lib/api';

export type AdminCommerceTab = 'suppliers' | 'physical' | 'digital' | 'services' | 'orders';

interface SupplierRow {
  id: string;
  code: string;
  name: string;
  supplierType: string;
  domainScope: string;
  supportedCountries: string[];
  approvalStatus: string;
  integrations: Array<{ id: string; adapterKey: string; baseUrl: string; lastHealthStatus: string }>;
}

interface CategoryRow {
  id: string;
  catalogType: string;
  nameAr: string;
  nameEn: string;
}

interface AdminProductRow {
  id: string;
  sku: string;
  slug: string;
  supplierName: string;
  titleAr: string;
  titleEn: string;
  supplierCostMinor?: number;
  sellingPriceMinor: number;
  sellerCommissionMinor: number;
  stockQuantity: number | null;
  status: string;
  digitalCategory?: string | null;
}

interface AdminServiceRow {
  id: string;
  slug: string;
  supplierName: string;
  titleAr: string;
  titleEn: string;
  providerCostMinor?: number;
  sellingPriceMinor: number;
  affiliateCommissionMinor: number;
  deliveryTimeHours: number;
  complianceApproved: boolean;
  isActive: boolean;
}

interface AdminOrderRow {
  id: string;
  orderNumber: string;
  orderType: string;
  countryCode: string;
  totalMinor: number;
  eligibleMarginMinor: number;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  customerName: string;
  customerPhone: string;
  customerCity: string | null;
  affiliateEmail: string | null;
  itemTitle: string | null;
  quantity: number;
  commissionStatus: string;
  commissionAmountMinor: number;
  shipment: { carrierName: string; trackingNumber: string; shipmentStatus: string } | null;
}

export function AdminCommerceSections(props: {
  section: AdminCommerceTab;
  lang: LanguageCode;
  notify: (ok: boolean, msg: string) => void;
  onMutated: () => void;
}) {
  const { section, lang, notify, onMutated } = props;
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [physical, setPhysical] = useState<AdminProductRow[]>([]);
  const [digital, setDigital] = useState<AdminProductRow[]>([]);
  const [services, setServices] = useState<AdminServiceRow[]>([]);
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [issuedDownloadUrl, setIssuedDownloadUrl] = useState<string | null>(null);

  // New supplier form
  const [supCode, setSupCode] = useState('');
  const [supName, setSupName] = useState('');
  const [supType, setSupType] = useState<'admin_internal' | 'external_api'>('admin_internal');
  const [supScope, setSupScope] = useState<'physical' | 'digital' | 'service' | 'mixed'>('physical');

  // New physical/digital product quick form
  const [prodSku, setProdSku] = useState('');
  const [prodSlug, setProdSlug] = useState('');
  const [prodTitleAr, setProdTitleAr] = useState('');
  const [prodTitleEn, setProdTitleEn] = useState('');
  const [prodSupplierId, setProdSupplierId] = useState('');
  const [prodCategoryId, setProdCategoryId] = useState('');
  const [prodCost, setProdCost] = useState('1000');
  const [prodPrice, setProdPrice] = useState('2800');
  const [prodComm, setProdComm] = useState('500');
  const [prodStock, setProdStock] = useState('100');

  const loadData = useCallback(async () => {
    try {
      const [supRes, catRes] = await Promise.all([
        apiRequest<SupplierRow[]>('/admin/suppliers', { tokenKey: 'qf_v2_admin' }),
        apiRequest<CategoryRow[]>('/catalog/categories'),
      ]);
      setSuppliers(supRes.data);
      setCategories(catRes.data);
      if (!prodSupplierId && supRes.data[0]) setProdSupplierId(supRes.data[0].id);

      if (section === 'physical') {
        const res = await apiRequest<AdminProductRow[]>('/admin/products/physical', { tokenKey: 'qf_v2_admin' });
        setPhysical(res.data);
        const firstCat = catRes.data.find((c) => c.catalogType === 'physical');
        if (firstCat) setProdCategoryId(firstCat.id);
      } else if (section === 'digital') {
        const res = await apiRequest<AdminProductRow[]>('/admin/products/digital', { tokenKey: 'qf_v2_admin' });
        setDigital(res.data);
        const firstCat = catRes.data.find((c) => c.catalogType === 'digital');
        if (firstCat) setProdCategoryId(firstCat.id);
      } else if (section === 'services') {
        const res = await apiRequest<AdminServiceRow[]>('/admin/services', { tokenKey: 'qf_v2_admin' });
        setServices(res.data);
        const firstCat = catRes.data.find((c) => c.catalogType === 'service');
        if (firstCat) setProdCategoryId(firstCat.id);
      } else if (section === 'orders') {
        const res = await apiRequest<AdminOrderRow[]>('/admin/orders', { tokenKey: 'qf_v2_admin' });
        setOrders(res.data);
      }
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Failed to load admin commerce module');
    }
  }, [section, notify, prodSupplierId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function createSupplier(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/admin/suppliers', {
        method: 'POST',
        tokenKey: 'qf_v2_admin',
        body: {
          code: supCode,
          name: supName,
          supplierType: supType,
          domainScope: supScope,
          supportedCountries: ['TN', 'SA', 'AE', 'EG', 'MA'],
        },
      });
      setSupCode('');
      setSupName('');
      await loadData();
      onMutated();
      notify(true, lang === 'ar' ? 'تمت إضافة المورد بنجاح' : 'Supplier created');
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Supplier creation failed');
    }
  }

  async function createPhysicalOrDigital(e: React.FormEvent, mode: 'physical' | 'digital') {
    e.preventDefault();
    try {
      const endpoint = mode === 'physical' ? '/admin/products/physical' : '/admin/products/digital';
      await apiRequest(endpoint, {
        method: 'POST',
        tokenKey: 'qf_v2_admin',
        body: {
          sku: prodSku,
          slug: prodSlug,
          supplierId: prodSupplierId,
          categoryId: prodCategoryId,
          titleAr: prodTitleAr,
          titleEn: prodTitleEn,
          titleFr: prodTitleEn,
          descriptionAr: prodTitleAr,
          descriptionEn: prodTitleEn,
          descriptionFr: prodTitleEn,
          supplierCostMinor: Number(prodCost),
          sellingPriceMinor: Number(prodPrice),
          affiliateCommissionType: 'fixed',
          affiliateCommissionValue: Number(prodComm),
          availableCountries: ['TN', 'SA', 'AE', 'QA', 'KW', 'EG', 'MA', 'DZ', 'JO'],
          ...(mode === 'physical'
            ? { stockQuantity: Number(prodStock) }
            : { digitalCategory: 'ebook', deliveryMode: 's3_file', maxDownloads: 5 }),
        },
      });
      setProdSku('');
      setProdSlug('');
      setProdTitleAr('');
      setProdTitleEn('');
      await loadData();
      onMutated();
      notify(true, lang === 'ar' ? 'تمت إضافة المنتج إلى الكتالوج بنجاح' : 'Product published');
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Product creation failed');
    }
  }

  async function createService(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/admin/services', {
        method: 'POST',
        tokenKey: 'qf_v2_admin',
        body: {
          slug: prodSlug,
          supplierId: prodSupplierId,
          categoryId: prodCategoryId,
          titleAr: prodTitleAr,
          titleEn: prodTitleEn,
          titleFr: prodTitleEn,
          descriptionAr: prodTitleAr,
          descriptionEn: prodTitleEn,
          descriptionFr: prodTitleEn,
          providerCostMinor: Number(prodCost),
          sellingPriceMinor: Number(prodPrice),
          affiliateCommissionMinor: Number(prodComm),
          deliveryTimeHours: 48,
          complianceApproved: true,
        },
      });
      setProdSlug('');
      setProdTitleAr('');
      setProdTitleEn('');
      await loadData();
      onMutated();
      notify(true, lang === 'ar' ? 'تمت إضافة الخدمة الرقمية المعتمدة بنجاح' : 'Compliant digital service created');
    } catch (err) {
      notify(false, err instanceof Error ? err.message : 'Service rejected by policy or validation');
    }
  }

  if (section === 'suppliers') {
    return (
      <div className="space-y-5">
        <form onSubmit={createSupplier} className="rounded-2xl bg-white border border-slate-200 p-5 grid sm:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs font-bold mb-1">Code</label>
            <input
              type="text"
              required
              dir="ltr"
              placeholder="sup_tn_01"
              value={supCode}
              onChange={(e) => setSupCode(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'اسم المورد' : 'Supplier Name'}</label>
            <input
              type="text"
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'النوع' : 'Type'}</label>
            <select
              value={supType}
              onChange={(e) => setSupType(e.target.value as 'admin_internal' | 'external_api')}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            >
              <option value="admin_internal">Admin Internal</option>
              <option value="external_api">External API</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold mb-1">{lang === 'ar' ? 'المجال' : 'Scope'}</label>
            <select
              value={supScope}
              onChange={(e) => setSupScope(e.target.value as 'physical' | 'digital' | 'service' | 'mixed')}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            >
              <option value="physical">Physical</option>
              <option value="digital">Digital</option>
              <option value="service">Service</option>
              <option value="mixed">Mixed</option>
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-xl bg-[#0F2854] text-white text-xs font-bold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{lang === 'ar' ? 'إضافة مورد' : 'Add Supplier'}</span>
          </button>
        </form>

        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">{lang === 'ar' ? 'المورد' : 'Supplier'}</th>
                <th className="p-3 text-start">Type / Scope</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-end">{lang === 'ar' ? 'إجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td className="p-3">
                    <div className="font-bold text-[#0F2854]">{s.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">{s.code}</div>
                  </td>
                  <td className="p-3 font-mono">
                    {s.supplierType} · {s.domainScope}
                  </td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold ${
                        s.approvalStatus === 'approved' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {s.approvalStatus}
                    </span>
                  </td>
                  <td className="p-3 text-end">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/admin/suppliers/${s.id}/approval`, {
                          method: 'PATCH',
                          tokenKey: 'qf_v2_admin',
                          body: { approvalStatus: s.approvalStatus === 'approved' ? 'suspended' : 'approved' },
                        });
                        await loadData();
                      }}
                      className="px-3 py-1 rounded-lg border border-slate-200 font-bold hover:bg-slate-50"
                    >
                      {s.approvalStatus === 'approved' ? 'تعليق' : 'اعتماد'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === 'physical' || section === 'digital') {
    const rows = section === 'physical' ? physical : digital;
    const filteredCats = categories.filter((c) => c.catalogType === section);
    return (
      <div className="space-y-5">
        <form
          onSubmit={(e) => createPhysicalOrDigital(e, section)}
          className="rounded-2xl bg-white border border-slate-200 p-5 grid sm:grid-cols-4 gap-3"
        >
          <input
            type="text"
            required
            dir="ltr"
            placeholder="SKU (e.g. QF-01)"
            value={prodSku}
            onChange={(e) => setProdSku(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="text"
            required
            dir="ltr"
            placeholder="slug-name"
            value={prodSlug}
            onChange={(e) => setProdSlug(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="text"
            required
            placeholder={lang === 'ar' ? 'العنوان بالعربية' : 'Arabic Title'}
            value={prodTitleAr}
            onChange={(e) => setProdTitleAr(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="English Title"
            value={prodTitleEn}
            onChange={(e) => setProdTitleEn(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <select
            value={prodSupplierId}
            onChange={(e) => setProdSupplierId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          >
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={prodCategoryId}
            onChange={(e) => setProdCategoryId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          >
            {filteredCats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nameAr}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-3 gap-1.5">
            <input
              type="number"
              required
              placeholder="Cost ¢"
              value={prodCost}
              onChange={(e) => setProdCost(e.target.value)}
              className="rounded-xl border border-slate-200 px-2 py-2 text-xs font-mono"
            />
            <input
              type="number"
              required
              placeholder="Price ¢"
              value={prodPrice}
              onChange={(e) => setProdPrice(e.target.value)}
              className="rounded-xl border border-slate-200 px-2 py-2 text-xs font-mono"
            />
            <input
              type="number"
              required
              placeholder="Comm ¢"
              value={prodComm}
              onChange={(e) => setProdComm(e.target.value)}
              className="rounded-xl border border-slate-200 px-2 py-2 text-xs font-mono"
            />
          </div>
          <div className="flex gap-2">
            {section === 'physical' && (
              <input
                type="number"
                required
                placeholder="Stock"
                value={prodStock}
                onChange={(e) => setProdStock(e.target.value)}
                className="w-20 rounded-xl border border-slate-200 px-2 py-2 text-xs font-mono"
              />
            )}
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-xl bg-[#0F2854] text-white text-xs font-bold"
            >
              {section === 'physical' ? <ShoppingBag className="w-3.5 h-3.5" /> : <Package className="w-3.5 h-3.5" />}
              <span>{lang === 'ar' ? 'نشر المنتج' : 'Publish'}</span>
            </button>
          </div>
        </form>

        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">{lang === 'ar' ? 'المنتج' : 'Product'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'التكلفة / البيع' : 'Cost / Price'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'عمولة المسوّق' : 'Commission'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                <th className="p-3 text-end">{lang === 'ar' ? 'إجراء' : 'Action'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className="p-3">
                    <div className="font-bold text-[#0F2854]">{p.titleAr}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {p.sku} · {p.supplierName} {p.stockQuantity !== null ? `· Stock ${p.stockQuantity}` : ''}
                    </div>
                  </td>
                  <td className="p-3 font-mono tabular-nums">
                    ${((p.supplierCostMinor || 0) / 100).toFixed(2)} / ${(p.sellingPriceMinor / 100).toFixed(2)}
                  </td>
                  <td className="p-3 font-mono font-bold text-emerald-700">
                    ${(p.sellerCommissionMinor / 100).toFixed(2)}
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded-full bg-[#EBF7FC] text-[#1C4D8D] font-bold">{p.status}</span>
                  </td>
                  <td className="p-3 text-end">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiRequest(`/admin/products/${p.id}/status`, {
                          method: 'PATCH',
                          tokenKey: 'qf_v2_admin',
                          body: { status: p.status === 'active' ? 'paused' : 'active' },
                        });
                        await loadData();
                      }}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 font-bold"
                    >
                      {p.status === 'active' ? 'إيقاف' : 'تفعيل'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === 'services') {
    const srvCats = categories.filter((c) => c.catalogType === 'service');
    return (
      <div className="space-y-5">
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs text-emerald-900 font-bold flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>
            {lang === 'ar'
              ? 'حماية الامتثال مفعّلة: يرفض النظام تلقائياً أي خدمة تعتمد على تفاعل وهمي أو شراء متابعين/لايكات.'
              : 'Compliance guard active: fake-engagement / bot-follower services are automatically rejected.'}
          </span>
        </div>

        <form onSubmit={createService} className="rounded-2xl bg-white border border-slate-200 p-5 grid sm:grid-cols-4 gap-3">
          <input
            type="text"
            required
            dir="ltr"
            placeholder="service-slug"
            value={prodSlug}
            onChange={(e) => setProdSlug(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="text"
            required
            placeholder={lang === 'ar' ? 'اسم الخدمة بالعربية' : 'Arabic Title'}
            value={prodTitleAr}
            onChange={(e) => setProdTitleAr(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <input
            type="text"
            required
            placeholder="English Title"
            value={prodTitleEn}
            onChange={(e) => setProdTitleEn(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />
          <select
            value={prodCategoryId}
            onChange={(e) => setProdCategoryId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
          >
            {srvCats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nameAr}
              </option>
            ))}
          </select>
          <input
            type="number"
            required
            placeholder="Provider Cost ¢"
            value={prodCost}
            onChange={(e) => setProdCost(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="number"
            required
            placeholder="Selling Price ¢"
            value={prodPrice}
            onChange={(e) => setProdPrice(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <input
            type="number"
            required
            placeholder="Affiliate Comm ¢"
            value={prodComm}
            onChange={(e) => setProdComm(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
          />
          <button type="submit" className="rounded-xl bg-[#0F2854] text-white text-xs font-bold py-2">
            {lang === 'ar' ? 'اعتماد ونشر الخدمة' : 'Approve & Publish'}
          </button>
        </form>

        <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="p-3 text-start">{lang === 'ar' ? 'الخدمة' : 'Service'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'التكلفة / البيع' : 'Cost / Price'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'عمولة المسوّق' : 'Commission'}</th>
                <th className="p-3 text-start">{lang === 'ar' ? 'الامتثال' : 'Compliance'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {services.map((s) => (
                <tr key={s.id}>
                  <td className="p-3">
                    <div className="font-bold text-[#0F2854]">{s.titleAr}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {s.slug} · {s.deliveryTimeHours}h
                    </div>
                  </td>
                  <td className="p-3 font-mono">
                    ${((s.providerCostMinor || 0) / 100).toFixed(2)} / ${(s.sellingPriceMinor / 100).toFixed(2)}
                  </td>
                  <td className="p-3 font-mono font-bold text-emerald-700">
                    ${(s.affiliateCommissionMinor / 100).toFixed(2)}
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold">
                      {s.complianceApproved ? 'Approved' : 'Pending'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Orders, Shipments & Commission Clearing
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-600">
          {lang === 'ar'
            ? 'إدارة الطلبات والشحنات وتصفية عمولات المبيعات (Pending → Available) أو عكسها عند المرتجع/الاسترجاع.'
            : 'Manage orders, shipments, digital payment confirmation, and atomic commission clearing/reversals.'}
        </div>
        <button
          type="button"
          onClick={async () => {
            const res = await apiRequest<{ ordersProcessed: number }>('/admin/commissions/clear-due', {
              method: 'POST',
              tokenKey: 'qf_v2_admin',
            });
            await loadData();
            onMutated();
            notify(true, `Cleared due commissions for ${res.data.ordersProcessed} order(s)`);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{lang === 'ar' ? 'تصفية العمولات المستحقة الآن' : 'Clear Due Commissions'}</span>
        </button>
      </div>

      {issuedDownloadUrl && (
        <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-3 text-xs text-indigo-900 flex items-center justify-between gap-3">
          <div>
            <strong>{lang === 'ar' ? 'تم إصدار رابط التحميل الرقمي المحمي:' : 'Private Digital Download Issued:'}</strong>{' '}
            <code className="font-mono break-all" dir="ltr">
              {issuedDownloadUrl}
            </code>
          </div>
          <button type="button" onClick={() => setIssuedDownloadUrl(null)} className="font-bold">
            ×
          </button>
        </div>
      )}

      <div className="rounded-2xl bg-white border border-slate-200 overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
            <tr>
              <th className="p-3 text-start">{lang === 'ar' ? 'الطلب' : 'Order'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'العميل والمسوّق' : 'Customer & Marketer'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'الحالة والدفع' : 'Status / Payment'}</th>
              <th className="p-3 text-start">{lang === 'ar' ? 'العمولة' : 'Commission'}</th>
              <th className="p-3 text-end">{lang === 'ar' ? 'إجراءات التشغيل' : 'Operations'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="p-3">
                  <div className="font-mono font-bold text-[#0F2854]" dir="ltr">
                    {o.orderNumber}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {o.orderType} · ${(o.totalMinor / 100).toFixed(2)} ({o.countryCode})
                  </div>
                </td>
                <td className="p-3">
                  <div className="font-bold">{o.customerName}</div>
                  <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                    {o.customerPhone} {o.affiliateEmail ? `· Aff: ${o.affiliateEmail}` : ''}
                  </div>
                </td>
                <td className="p-3">
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 font-bold text-[#0F2854]">{o.orderStatus}</span>
                  <div className="text-[10px] text-slate-500 mt-1">
                    {o.paymentMethod} · {o.paymentStatus}
                  </div>
                </td>
                <td className="p-3 font-mono">
                  <div className="font-bold text-emerald-700">${(o.commissionAmountMinor / 100).toFixed(2)}</div>
                  <div className="text-[10px] text-slate-500">{o.commissionStatus}</div>
                </td>
                <td className="p-3 text-end">
                  <div className="inline-flex flex-wrap justify-end gap-1.5">
                    {o.orderType !== 'physical' && o.paymentStatus === 'unpaid' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await apiRequest<{
                            entitlements: Array<{ downloadPath: string }>;
                          }>(`/admin/orders/${o.id}/confirm-payment`, {
                            method: 'POST',
                            tokenKey: 'qf_v2_admin',
                            body: { paymentReference: `PAY-${Date.now()}` },
                          });
                          if (res.data.entitlements?.[0]?.downloadPath) {
                            setIssuedDownloadUrl(res.data.entitlements[0].downloadPath);
                          }
                          await loadData();
                          onMutated();
                          notify(true, 'Payment confirmed');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold"
                      >
                        تأكيد الدفع
                      </button>
                    )}

                    {o.orderType === 'physical' && ['pending', 'confirmed'].includes(o.orderStatus) && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/orders/${o.id}/shipment`, {
                            method: 'POST',
                            tokenKey: 'qf_v2_admin',
                            body: {
                              carrierName: 'Aramex MENA',
                              trackingNumber: `TRK-${o.orderNumber.slice(-6)}`,
                              shipmentStatus: 'in_transit',
                            },
                          });
                          await loadData();
                          notify(true, 'Shipment dispatched');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EBF7FC] text-[#1C4D8D] font-bold"
                      >
                        <Truck className="w-3 h-3" />
                        <span>شحن</span>
                      </button>
                    )}

                    {o.orderType === 'physical' && ['pending', 'confirmed', 'shipped'].includes(o.orderStatus) && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/orders/${o.id}/status`, {
                            method: 'PATCH',
                            tokenKey: 'qf_v2_admin',
                            body: { status: 'delivered' },
                          });
                          await loadData();
                          onMutated();
                          notify(true, 'Marked Delivered — Pending commissions posted');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>تسليم</span>
                      </button>
                    )}

                    {o.orderType === 'service' && o.paymentStatus === 'paid' && o.orderStatus === 'processing' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/orders/${o.id}/status`, {
                            method: 'PATCH',
                            tokenKey: 'qf_v2_admin',
                            body: { status: 'completed' },
                          });
                          await loadData();
                          onMutated();
                          notify(true, 'Service completed — Pending commissions posted');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                      >
                        إكمال الخدمة
                      </button>
                    )}

                    {o.commissionStatus === 'pending' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/commissions/clear/${o.id}`, {
                            method: 'POST',
                            tokenKey: 'qf_v2_admin',
                          });
                          await loadData();
                          onMutated();
                          notify(true, 'Pending commission cleared to Available!');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#0F2854] text-white font-bold"
                      >
                        تحرير العمولة
                      </button>
                    )}

                    {!['returned', 'refunded', 'cancelled'].includes(o.orderStatus) && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiRequest(`/admin/orders/${o.id}/status`, {
                            method: 'PATCH',
                            tokenKey: 'qf_v2_admin',
                            body: {
                              status: o.orderType === 'physical' ? 'returned' : 'refunded',
                              reason: 'Admin return/refund',
                            },
                          });
                          await loadData();
                          onMutated();
                          notify(true, 'Order reversed & Pending commissions rolled back');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200 font-bold"
                      >
                        {o.orderType === 'physical' ? 'مرتجع' : 'استرجاع'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
