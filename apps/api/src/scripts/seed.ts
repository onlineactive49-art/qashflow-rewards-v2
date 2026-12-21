import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Pool, type PoolClient } from 'pg';
import { ADMIN_PERMISSIONS } from '@qashflow/shared';
import { ENV } from '../common/config/env';

const CURRENCIES = [
  { code: 'USD', nameAr: 'دولار أمريكي', nameEn: 'US Dollar', nameFr: 'Dollar US', symAr: '$', symLat: 'USD', dec: 2, rate: 1.0 },
  { code: 'EUR', nameAr: 'يورو', nameEn: 'Euro', nameFr: 'Euro', symAr: '€', symLat: 'EUR', dec: 2, rate: 0.92 },
  { code: 'GBP', nameAr: 'جنيه إسترليني', nameEn: 'British Pound', nameFr: 'Livre sterling', symAr: '£', symLat: 'GBP', dec: 2, rate: 0.79 },
  { code: 'TND', nameAr: 'دينار تونسي', nameEn: 'Tunisian Dinar', nameFr: 'Dinar tunisien', symAr: 'د.ت', symLat: 'TND', dec: 3, rate: 3.12 },
  { code: 'SAR', nameAr: 'ريال سعودي', nameEn: 'Saudi Riyal', nameFr: 'Riyal saoudien', symAr: 'ر.س', symLat: 'SAR', dec: 2, rate: 3.75 },
  { code: 'AED', nameAr: 'درهم إماراتي', nameEn: 'UAE Dirham', nameFr: 'Dirham EAU', symAr: 'د.إ', symLat: 'AED', dec: 2, rate: 3.6725 },
  { code: 'QAR', nameAr: 'ريال قطري', nameEn: 'Qatari Riyal', nameFr: 'Riyal qatari', symAr: 'ر.ق', symLat: 'QAR', dec: 2, rate: 3.64 },
  { code: 'KWD', nameAr: 'دينار كويتي', nameEn: 'Kuwaiti Dinar', nameFr: 'Dinar koweïtien', symAr: 'د.ك', symLat: 'KWD', dec: 3, rate: 0.307 },
  { code: 'BHD', nameAr: 'دينار بحريني', nameEn: 'Bahraini Dinar', nameFr: 'Dinar bahreïni', symAr: 'د.ب', symLat: 'BHD', dec: 3, rate: 0.377 },
  { code: 'OMR', nameAr: 'ريال عُماني', nameEn: 'Omani Rial', nameFr: 'Rial omanais', symAr: 'ر.ع', symLat: 'OMR', dec: 3, rate: 0.385 },
  { code: 'EGP', nameAr: 'جنيه مصري', nameEn: 'Egyptian Pound', nameFr: 'Livre égyptienne', symAr: 'ج.م', symLat: 'EGP', dec: 2, rate: 49.5 },
  { code: 'MAD', nameAr: 'درهم مغربي', nameEn: 'Moroccan Dirham', nameFr: 'Dirham marocain', symAr: 'د.م', symLat: 'MAD', dec: 2, rate: 10.0 },
  { code: 'DZD', nameAr: 'دينار جزائري', nameEn: 'Algerian Dinar', nameFr: 'Dinar algérien', symAr: 'د.ج', symLat: 'DZD', dec: 2, rate: 134.5 },
  { code: 'JOD', nameAr: 'دينار أردني', nameEn: 'Jordanian Dinar', nameFr: 'Dinar jordanien', symAr: 'د.أ', symLat: 'JOD', dec: 3, rate: 0.709 },
  { code: 'IQD', nameAr: 'دينار عراقي', nameEn: 'Iraqi Dinar', nameFr: 'Dinar irakien', symAr: 'د.ع', symLat: 'IQD', dec: 0, rate: 1310.0 },
];

const COUNTRIES = [
  { code: 'TN', nameAr: 'تونس', nameEn: 'Tunisia', nameFr: 'Tunisie', curr: 'TND', dial: '+216', minWd: 641, ship: 250 },
  { code: 'SA', nameAr: 'السعودية', nameEn: 'Saudi Arabia', nameFr: 'Arabie saoudite', curr: 'SAR', dial: '+966', minWd: 2000, ship: 500 },
  { code: 'AE', nameAr: 'الإمارات', nameEn: 'United Arab Emirates', nameFr: 'Émirats arabes unis', curr: 'AED', dial: '+971', minWd: 2000, ship: 500 },
  { code: 'QA', nameAr: 'قطر', nameEn: 'Qatar', nameFr: 'Qatar', curr: 'QAR', dial: '+974', minWd: 2000, ship: 500 },
  { code: 'KW', nameAr: 'الكويت', nameEn: 'Kuwait', nameFr: 'Koweït', curr: 'KWD', dial: '+965', minWd: 2000, ship: 500 },
  { code: 'BH', nameAr: 'البحرين', nameEn: 'Bahrain', nameFr: 'Bahreïn', curr: 'BHD', dial: '+973', minWd: 2000, ship: 500 },
  { code: 'OM', nameAr: 'عُمان', nameEn: 'Oman', nameFr: 'Oman', curr: 'OMR', dial: '+968', minWd: 2000, ship: 500 },
  { code: 'EG', nameAr: 'مصر', nameEn: 'Egypt', nameFr: 'Égypte', curr: 'EGP', dial: '+20', minWd: 1500, ship: 300 },
  { code: 'MA', nameAr: 'المغرب', nameEn: 'Morocco', nameFr: 'Maroc', curr: 'MAD', dial: '+212', minWd: 1500, ship: 350 },
  { code: 'DZ', nameAr: 'الجزائر', nameEn: 'Algeria', nameFr: 'Algérie', curr: 'DZD', dial: '+213', minWd: 1500, ship: 400 },
  { code: 'JO', nameAr: 'الأردن', nameEn: 'Jordan', nameFr: 'Jordanie', curr: 'JOD', dial: '+962', minWd: 2000, ship: 400 },
  { code: 'IQ', nameAr: 'العراق', nameEn: 'Iraq', nameFr: 'Irak', curr: 'IQD', dial: '+964', minWd: 2000, ship: 450 },
  { code: 'LB', nameAr: 'لبنان', nameEn: 'Lebanon', nameFr: 'Liban', curr: 'USD', dial: '+961', minWd: 2000, ship: 400 },
  { code: 'FR', nameAr: 'فرنسا', nameEn: 'France', nameFr: 'France', curr: 'EUR', dial: '+33', minWd: 2000, ship: 700 },
  { code: 'GB', nameAr: 'المملكة المتحدة', nameEn: 'United Kingdom', nameFr: 'Royaume-Uni', curr: 'GBP', dial: '+44', minWd: 2000, ship: 700 },
  { code: 'US', nameAr: 'الولايات المتحدة', nameEn: 'United States', nameFr: 'États-Unis', curr: 'USD', dial: '+1', minWd: 2000, ship: 700 },
];

const SYSTEM_ACCOUNTS = [
  { code: 'SYS:CASH_GATEWAY:USD', accountType: 'asset', bucket: 'cash_gateway' },
  { code: 'SYS:PLATFORM_REVENUE:USD', accountType: 'revenue', bucket: 'platform_revenue' },
  { code: 'SYS:COMMISSION_EXPENSE:USD', accountType: 'expense', bucket: 'commission_expense' },
  { code: 'SYS:WITHDRAWAL_FEES:USD', accountType: 'revenue', bucket: 'withdrawal_fees' },
  { code: 'SYS:PAYOUT_CLEARING:USD', accountType: 'liability', bucket: 'payout_clearing' },
  { code: 'SYS:POINTS_POOL:USD', accountType: 'expense', bucket: 'points' },
];

const ALL_PERMS = Object.values(ADMIN_PERMISSIONS);

const ROLES: Array<{ code: string; nameAr: string; nameEn: string; perms: string[] }> = [
  { code: 'super_admin', nameAr: 'مدير عام', nameEn: 'Super Admin', perms: ALL_PERMS },
  {
    code: 'finance',
    nameAr: 'الإدارة المالية',
    nameEn: 'Finance Admin',
    perms: [
      ADMIN_PERMISSIONS.OVERVIEW_READ,
      ADMIN_PERMISSIONS.WALLETS_READ,
      ADMIN_PERMISSIONS.LEDGER_ADJUST,
      ADMIN_PERMISSIONS.PAYOUTS_READ,
      ADMIN_PERMISSIONS.PAYOUTS_APPROVE,
      ADMIN_PERMISSIONS.PAYMENTS_READ,
      ADMIN_PERMISSIONS.PAYMENTS_WRITE,
      ADMIN_PERMISSIONS.COMMISSIONS_READ,
      ADMIN_PERMISSIONS.COMMISSIONS_WRITE,
      ADMIN_PERMISSIONS.AUDIT_READ,
    ],
  },
  {
    code: 'operations',
    nameAr: 'مدير العمليات',
    nameEn: 'Operations Manager',
    perms: [
      ADMIN_PERMISSIONS.OVERVIEW_READ,
      ADMIN_PERMISSIONS.USERS_READ,
      ADMIN_PERMISSIONS.USERS_WRITE,
      ADMIN_PERMISSIONS.COUNTRIES_READ,
      ADMIN_PERMISSIONS.COUNTRIES_WRITE,
      ADMIN_PERMISSIONS.CURRENCIES_READ,
      ADMIN_PERMISSIONS.CURRENCIES_WRITE,
      ADMIN_PERMISSIONS.ORDERS_READ,
      ADMIN_PERMISSIONS.ORDERS_WRITE,
      ADMIN_PERMISSIONS.SUPPLIERS_READ,
      ADMIN_PERMISSIONS.SUPPLIERS_WRITE,
      ADMIN_PERMISSIONS.AFFILIATE_READ,
      ADMIN_PERMISSIONS.AUDIT_READ,
    ],
  },
  {
    code: 'catalog',
    nameAr: 'مدير الكتالوج',
    nameEn: 'Catalog Manager',
    perms: [
      ADMIN_PERMISSIONS.OVERVIEW_READ,
      ADMIN_PERMISSIONS.PRODUCTS_READ,
      ADMIN_PERMISSIONS.PRODUCTS_WRITE,
      ADMIN_PERMISSIONS.SERVICES_READ,
      ADMIN_PERMISSIONS.SERVICES_WRITE,
      ADMIN_PERMISSIONS.SUPPLIERS_READ,
    ],
  },
  {
    code: 'risk',
    nameAr: 'مكافحة الاحتيال',
    nameEn: 'Risk & Fraud Analyst',
    perms: [
      ADMIN_PERMISSIONS.OVERVIEW_READ,
      ADMIN_PERMISSIONS.USERS_READ,
      ADMIN_PERMISSIONS.USERS_WRITE,
      ADMIN_PERMISSIONS.FRAUD_READ,
      ADMIN_PERMISSIONS.FRAUD_RESOLVE,
      ADMIN_PERMISSIONS.PAYOUTS_READ,
      ADMIN_PERMISSIONS.AUDIT_READ,
    ],
  },
  {
    code: 'support',
    nameAr: 'الدعم الفني',
    nameEn: 'Support Agent',
    perms: [
      ADMIN_PERMISSIONS.OVERVIEW_READ,
      ADMIN_PERMISSIONS.USERS_READ,
      ADMIN_PERMISSIONS.ORDERS_READ,
      ADMIN_PERMISSIONS.PAYOUTS_READ,
    ],
  },
];

const DEFAULT_SETTINGS: Record<string, unknown> = {
  brand: { name: 'QashFlow Rewards', defaultLanguage: 'ar', maintenanceMode: false },
  affiliate: {
    enabled: true,
    maxLevels: 3,
    level1Pct: 10,
    level2Pct: 5,
    level3Pct: 2,
    maxMarginAllocationPct: 85,
    signupBonusMinor: 0,
    depositCommissionPct: 0,
    codClearingHours: 48,
    digitalRefundWindowDays: 7,
    cpaHoldDays: 7,
  },
  pilot: {
    primaryCountries: ['TN', 'SA'],
  },
};

const MENA_COUNTRIES = ['TN', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'EG', 'MA', 'DZ', 'JO', 'IQ', 'LB', 'FR', 'GB', 'US'];
const COD_COUNTRIES = ['TN', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'EG', 'MA', 'DZ', 'JO', 'IQ', 'LB'];

function writeVaultFile(objectKey: string, content: string): { objectKey: string; sha256: string; sizeBytes: number } {
  const vaultDir = process.env.PRIVATE_VAULT_DIR
    ? path.resolve(process.env.PRIVATE_VAULT_DIR)
    : path.resolve(process.cwd(), '.private_vault');
  const full = path.resolve(vaultDir, objectKey);
  fs.mkdirSync(path.dirname(full), { recursive: true, mode: 0o700 });
  const buf = Buffer.from(content, 'utf8');
  fs.writeFileSync(full, buf, { mode: 0o600 });
  return {
    objectKey,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    sizeBytes: buf.length,
  };
}

async function seedPhase2Catalog(client: PoolClient): Promise<void> {
  // 1. Seed 2 approved internal suppliers
  const supPhys = await client.query<{ id: string }>(
    `INSERT INTO suppliers (code, name, supplier_type, domain_scope, supported_countries, contact_email, approval_status)
     VALUES ('qashflow_mena_cod', 'QashFlow MENA Logistics & COD Warehouse', 'admin_internal', 'physical', $1, 'ops@qashflow.local', 'approved')
     ON CONFLICT (code) DO UPDATE SET approval_status = 'approved'
     RETURNING id`,
    [COD_COUNTRIES]
  );
  const supDig = await client.query<{ id: string }>(
    `INSERT INTO suppliers (code, name, supplier_type, domain_scope, supported_countries, contact_email, approval_status)
     VALUES ('qashflow_digital_studio', 'QashFlow Digital & Creative Studio', 'admin_internal', 'mixed', $1, 'studio@qashflow.local', 'approved')
     ON CONFLICT (code) DO UPDATE SET approval_status = 'approved'
     RETURNING id`,
    [MENA_COUNTRIES]
  );
  const physSupplierId = supPhys.rows[0].id;
  const digSupplierId = supDig.rows[0].id;

  // 2. Seed 6 product & service categories
  const categories = [
    { slug: 'smart-electronics', type: 'physical', ar: 'إلكترونيات ذكية', en: 'Smart Electronics', fr: 'Électronique intelligente', icon: 'watch', order: 1 },
    { slug: 'home-lifestyle', type: 'physical', ar: 'المنزل ونمط الحياة', en: 'Home & Lifestyle', fr: 'Maison & Style de vie', icon: 'home', order: 2 },
    { slug: 'business-ebooks', type: 'digital', ar: 'كتب وأدلة الأعمال', en: 'Business E-books & Guides', fr: 'E-books & Guides Business', icon: 'book', order: 3 },
    { slug: 'templates-kits', type: 'digital', ar: 'قوالب وأدوات جاهزة', en: 'Templates & Productivity Kits', fr: 'Modèles & Kits Productivité', icon: 'layers', order: 4 },
    { slug: 'design-branding', type: 'service', ar: 'التصميم والهوية البصرية', en: 'Graphic Design & Branding', fr: 'Design Graphique & Branding', icon: 'palette', order: 5 },
    { slug: 'seo-web-growth', type: 'service', ar: 'تطوير المواقع وخدمات SEO', en: 'Web Development & SEO', fr: 'Développement Web & SEO', icon: 'globe', order: 6 },
  ];

  const catIds = new Map<string, string>();
  for (const cat of categories) {
    const r = await client.query<{ id: string }>(
      `INSERT INTO product_categories (catalog_type, slug, name_ar, name_en, name_fr, icon, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (slug) DO UPDATE SET name_ar = EXCLUDED.name_ar, name_en = EXCLUDED.name_en, name_fr = EXCLUDED.name_fr
       RETURNING id`,
      [cat.type, cat.slug, cat.ar, cat.en, cat.fr, cat.icon, cat.order]
    );
    catIds.set(cat.slug, r.rows[0].id);
  }

  // 3. Seed 2 Physical COD Products (values in USD minor cents)
  const physicalProducts = [
    {
      sku: 'QF-PHY-WATCH-01',
      slug: 'smart-fitness-watch-pro',
      cat: 'smart-electronics',
      titleAr: 'ساعة ذكية رياضية مقاومة للماء Pro X2',
      titleEn: 'Pro X2 Waterproof Smart Fitness Watch',
      titleFr: 'Montre Connectée Sport Étanche Pro X2',
      descAr: 'ساعة ذكية بشاشة AMOLED عالية الدقة، قياس نبضات القلب والنوم، بطارية تدوم 10 أيام، مع الدفع عند الاستلام.',
      descEn: 'AMOLED smartwatch with heart-rate & sleep tracking, 10-day battery life, and Cash on Delivery across MENA.',
      descFr: 'Montre intelligente AMOLED avec suivi cardiaque, autonomie de 10 jours et paiement à la livraison.',
      specs: { battery: '10 Days', waterResistance: 'IP68', display: '1.43" AMOLED', warranty: '12 Months' },
      cost: 1800,
      price: 4200,
      commType: 'fixed',
      commVal: 800,
      maxRefMargin: 1600,
      stock: 250,
    },
    {
      sku: 'QF-PHY-BLENDER-02',
      slug: 'portable-usb-blender-fresh',
      cat: 'home-lifestyle',
      titleAr: 'خلاط عصائر محمول قابل للشحن USB-C',
      titleEn: 'Portable USB-C Fresh Juice Blender',
      titleFr: 'Mixeur Portable Rechargeable USB-C',
      descAr: 'خلاط عصائر محمول بست شفرات فولاذية مقاوم للصدمات، مثالي للسفر والعمل والرياضة مع شحن سريع.',
      descEn: 'Six-blade stainless steel portable blender with USB-C fast charging, ideal for travel, gym, and office.',
      descFr: 'Mixeur portable 6 lames en acier inoxydable avec recharge rapide USB-C, idéal pour le bureau et le sport.',
      specs: { capacity: '450ml', blades: '6 Stainless Steel', charging: 'USB-C' },
      cost: 1200,
      price: 3000,
      commType: 'fixed',
      commVal: 600,
      maxRefMargin: 1200,
      stock: 300,
    },
  ];

  for (const p of physicalProducts) {
    await client.query(
      `INSERT INTO products
         (sku, slug, supplier_id, category_id, product_type, title_ar, title_en, title_fr,
          description_ar, description_en, description_fr, specs,
          supplier_cost_minor, selling_price_minor, affiliate_commission_type, affiliate_commission_value,
          max_referral_margin_minor, stock_quantity, available_countries, cod_allowed, refund_window_days, status)
       VALUES ($1,$2,$3,$4,'physical',$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16,$17,$18,true,2,'active')
       ON CONFLICT (sku) DO NOTHING`,
      [
        p.sku,
        p.slug,
        physSupplierId,
        catIds.get(p.cat),
        p.titleAr,
        p.titleEn,
        p.titleFr,
        p.descAr,
        p.descEn,
        p.descFr,
        JSON.stringify(p.specs),
        p.cost,
        p.price,
        p.commType,
        p.commVal,
        p.maxRefMargin,
        p.stock,
        COD_COUNTRIES,
      ]
    );
  }

  // 4. Seed 2 Digital Products with real encrypted/private vault files
  const ebookFile = writeVaultFile(
    'digital/QF-DIG-ECOM-01_mena-ecommerce-playbook.txt',
    `QASHFLOW REWARDS — MENA E-COMMERCE & COD AFFILIATE PLAYBOOK (EDITION 2026)\n=========================================================================\n1. Choosing winning physical COD products in Tunisia, Saudi Arabia, UAE & Maghreb\n2. Structuring high-converting Arabic RTL landing pages\n3. Measuring true delivery confirmation rates and margin preservation\n`
  );
  const templateFile = writeVaultFile(
    'digital/QF-DIG-NOTION-02_agency-crm-template.json',
    JSON.stringify(
      {
        name: 'QashFlow Agency & E-commerce OS Template v2',
        modules: ['Order Pipeline', 'Supplier Directory', 'Ad Spend ROAS Tracker', 'Affiliate KPI Sheet'],
        license: 'Single Commercial Buyer License',
      },
      null,
      2
    )
  );

  const digitalProducts = [
    {
      sku: 'QF-DIG-ECOM-01',
      slug: 'mena-cod-ecommerce-playbook',
      cat: 'business-ebooks',
      digitalCategory: 'ebook',
      titleAr: 'الدليل العملي الشامل للتجارة الإلكترونية والدفع عند الاستلام في العالم العربي',
      titleEn: 'Complete MENA E-Commerce & COD Playbook',
      titleFr: 'Guide Complet E-Commerce & COD au Maghreb et Golfe',
      descAr: 'كتاب رقمي احترافي يشرح خطوات اختيار المنتجات الرابحة، إدارة الموردين، ورفع نسبة تأكيد وتسليم الطلبات.',
      descEn: 'Actionable digital playbook covering winning COD product selection, supplier operations, and delivery rate optimization.',
      descFr: 'Guide numérique complet pour choisir des produits gagnants, gérer vos fournisseurs et optimiser la livraison.',
      cost: 200,
      price: 1900,
      commType: 'fixed',
      commVal: 500,
      maxRefMargin: 1200,
      vault: ebookFile,
      maxDownloads: 5,
    },
    {
      sku: 'QF-DIG-NOTION-02',
      slug: 'ecommerce-operations-template-kit',
      cat: 'templates-kits',
      digitalCategory: 'template',
      titleAr: 'حزمة قوالب إدارة المتاجر وحملات التسويق بالعمولة',
      titleEn: 'E-Commerce Operations & Affiliate CRM Template Kit',
      titleFr: 'Kit de Modèles CRM E-Commerce & Affiliation',
      descAr: 'قوالب جاهزة لمتابعة الطلبات، حساب هوامش الربح، إدارة الموردين، وتحليل عائد الإعلانات.',
      descEn: 'Ready-to-use operations kit for order pipelines, net margin accounting, supplier tracking, and ROAS analytics.',
      descFr: 'Modèles prêts à l’emploi pour suivre vos commandes, marges nettes, fournisseurs et performances publicitaires.',
      cost: 300,
      price: 2900,
      commType: 'fixed',
      commVal: 800,
      maxRefMargin: 1800,
      vault: templateFile,
      maxDownloads: 5,
    },
  ];

  for (const d of digitalProducts) {
    const pRes = await client.query<{ id: string }>(
      `INSERT INTO products
         (sku, slug, supplier_id, category_id, product_type, title_ar, title_en, title_fr,
          description_ar, description_en, description_fr,
          supplier_cost_minor, selling_price_minor, affiliate_commission_type, affiliate_commission_value,
          max_referral_margin_minor, stock_quantity, available_countries, cod_allowed, refund_window_days, status)
       VALUES ($1,$2,$3,$4,'digital',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NULL,$16,false,7,'active')
       ON CONFLICT (sku) DO UPDATE SET updated_at = products.updated_at
       RETURNING id`,
      [
        d.sku,
        d.slug,
        digSupplierId,
        catIds.get(d.cat),
        d.titleAr,
        d.titleEn,
        d.titleFr,
        d.descAr,
        d.descEn,
        d.descFr,
        d.cost,
        d.price,
        d.commType,
        d.commVal,
        d.maxRefMargin,
        MENA_COUNTRIES,
      ]
    );
    await client.query(
      `INSERT INTO digital_products
         (product_id, digital_category, delivery_mode, s3_object_key, file_sha256, file_size_bytes, max_downloads)
       VALUES ($1,$2,'s3_file',$3,$4,$5,$6)
       ON CONFLICT (product_id) DO UPDATE SET
         s3_object_key = EXCLUDED.s3_object_key,
         file_sha256 = EXCLUDED.file_sha256,
         file_size_bytes = EXCLUDED.file_size_bytes`,
      [pRes.rows[0].id, d.digitalCategory, d.vault.objectKey, d.vault.sha256, d.vault.sizeBytes, d.maxDownloads]
    );
  }

  // 5. Seed 2 Compliant Digital Services (strictly legitimate — zero fake engagement)
  const services = [
    {
      slug: 'brand-identity-design-kit',
      cat: 'design-branding',
      titleAr: 'تصميم هوية بصرية كاملة وشعار احترافي للمتاجر',
      titleEn: 'Complete Brand Identity & Logo Design Package',
      titleFr: 'Pack Identité Visuelle Complète & Logo',
      descAr: 'تصميم شعار احترافي مع دليل الألوان والخطوط وقوالب منشورات رسمية للمتجر الإلكتروني خلال 72 ساعة.',
      descEn: 'Custom vector logo, brand color & typography guidelines, and official store social templates delivered in 72h.',
      descFr: 'Création de logo vectoriel, charte graphique complète et templates professionnels livrés en 72h.',
      cost: 4000,
      price: 9500,
      comm: 1500,
      hours: 72,
      briefSchema: [
        { field: 'brandName', labelAr: 'اسم العلامة التجارية', required: true },
        { field: 'industry', labelAr: 'مجال النشاط', required: true },
        { field: 'colorPreferences', labelAr: 'الألوان المفضلة', required: false },
      ],
    },
    {
      slug: 'technical-seo-store-audit',
      cat: 'seo-web-growth',
      titleAr: 'تدقيق تقني شامل وتحسين محركات البحث SEO للمتاجر',
      titleEn: 'Comprehensive Technical SEO & Storefront Speed Audit',
      titleFr: 'Audit SEO Technique Complet & Optimisation Vitesse',
      descAr: 'فحص شامل للأداء وسرعة التحميل وبنية الكلمات المفتاحية وCore Web Vitals مع خطة تحسين عملية.',
      descEn: 'Full technical SEO, Core Web Vitals performance audit, structured data review, and actionable growth plan.',
      descFr: 'Audit SEO technique complet, analyse Core Web Vitals, données structurées et plan d’action priorisé.',
      cost: 3000,
      price: 7500,
      comm: 1200,
      hours: 48,
      briefSchema: [
        { field: 'websiteUrl', labelAr: 'رابط الموقع أو المتجر', required: true },
        { field: 'targetCountries', labelAr: 'الدول المستهدفة', required: true },
      ],
    },
  ];

  for (const sv of services) {
    await client.query(
      `INSERT INTO services
         (slug, supplier_id, category_id, title_ar, title_en, title_fr,
          description_ar, description_en, description_fr,
          provider_cost_minor, selling_price_minor, affiliate_commission_minor,
          delivery_time_hours, brief_schema, compliance_approved, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,true,true)
       ON CONFLICT (slug) DO NOTHING`,
      [
        sv.slug,
        digSupplierId,
        catIds.get(sv.cat),
        sv.titleAr,
        sv.titleEn,
        sv.titleFr,
        sv.descAr,
        sv.descEn,
        sv.descFr,
        sv.cost,
        sv.price,
        sv.comm,
        sv.hours,
        JSON.stringify(sv.briefSchema),
      ]
    );
  }
}

async function seedPhase5Payments(client: PoolClient): Promise<void> {
  const providers = [
    {
      code: 'tn_d17_settlement',
      ar: 'D17 — البريد التونسي (تسوية محلية)',
      en: 'D17 — La Poste Tunisienne (Local Settlement)',
      fr: 'D17 — La Poste Tunisienne (Règlement Local)',
      direction: 'payout',
      adapterKey: 'manual_bank_payout_v1',
      countries: ['TN'],
      currencies: ['TND', 'USD'],
      feeFixed: 50,
      feePct: 0,
      minAmt: 641,
      maxAmt: 100000,
      verified: true,
      active: true,
    },
    {
      code: 'tn_flouci_settlement',
      ar: 'Flouci — محفظة تونسية (تسوية معتمدة)',
      en: 'Flouci Wallet Tunisia (Merchant Settlement)',
      fr: 'Flouci Tunisie (Règlement Marchand)',
      direction: 'payout',
      adapterKey: 'manual_bank_payout_v1',
      countries: ['TN'],
      currencies: ['TND', 'USD'],
      feeFixed: 50,
      feePct: 1.0,
      minAmt: 641,
      maxAmt: 150000,
      verified: true,
      active: true,
    },
    {
      code: 'tn_bank_rib',
      ar: 'تحويل بنكي تونسي (RIB)',
      en: 'Tunisia Local Bank Transfer (RIB)',
      fr: 'Virement Bancaire Tunisien (RIB)',
      direction: 'payout',
      adapterKey: 'manual_bank_payout_v1',
      countries: ['TN'],
      currencies: ['TND', 'USD'],
      feeFixed: 100,
      feePct: 0,
      minAmt: 1500,
      maxAmt: 500000,
      verified: true,
      active: true,
    },
    {
      code: 'sa_local_iban',
      ar: 'تحويل بنكي محلي سريع (IBAN السعودية)',
      en: 'Saudi Arabia Local Bank Transfer (IBAN)',
      fr: 'Virement Bancaire Local Arabie Saoudite (IBAN)',
      direction: 'payout',
      adapterKey: 'manual_bank_payout_v1',
      countries: ['SA'],
      currencies: ['SAR', 'USD'],
      feeFixed: 100,
      feePct: 0,
      minAmt: 2000,
      maxAmt: 1000000,
      verified: true,
      active: true,
    },
    {
      code: 'ae_local_iban',
      ar: 'تحويل بنكي محلي (IBAN الإمارات)',
      en: 'UAE Local Bank Transfer (IBAN)',
      fr: 'Virement Bancaire Local EAU (IBAN)',
      direction: 'payout',
      adapterKey: 'manual_bank_payout_v1',
      countries: ['AE'],
      currencies: ['AED', 'USD'],
      feeFixed: 100,
      feePct: 0,
      minAmt: 2000,
      maxAmt: 1000000,
      verified: true,
      active: true,
    },
    {
      code: 'mena_global_bank_wire',
      ar: 'تحويل بنكي دولي معتمد (SWIFT / SEPA)',
      en: 'Licensed International Bank Wire (SWIFT / SEPA)',
      fr: 'Virement Bancaire International Agréé (SWIFT / SEPA)',
      direction: 'payout',
      adapterKey: 'manual_bank_payout_v1',
      countries: MENA_COUNTRIES,
      currencies: ['USD', 'EUR', 'GBP', 'SAR', 'AED', 'QAR', 'KWD', 'BHD', 'OMR', 'EGP', 'MAD', 'DZD', 'JOD'],
      feeFixed: 300,
      feePct: 1.0,
      minAmt: 2000,
      maxAmt: 1000000,
      verified: true,
      active: true,
    },
    {
      code: 'usdt_trc20_licensed',
      ar: 'USDT TRC-20 (مغلق افتراضياً — يتطلب ترخيصاً محلياً)',
      en: 'USDT TRC-20 (Disabled by default — Licensed Jurisdictions Only)',
      fr: 'USDT TRC-20 (Désactivé par défaut — Juridictions Autorisées Uniquement)',
      direction: 'payout',
      adapterKey: 'licensed_crypto_payout_v1',
      countries: ['AE', 'US', 'GB'],
      currencies: ['USD'],
      feeFixed: 100,
      feePct: 0.5,
      minAmt: 2000,
      maxAmt: 500000,
      verified: false,
      active: false,
    },
  ];

  for (const p of providers) {
    await client.query(
      `INSERT INTO payment_providers
         (code, display_name_ar, display_name_en, display_name_fr, direction, adapter_key,
          supported_countries, supported_currencies, fee_fixed_minor, fee_percent,
          min_amount_minor, max_amount_minor, compliance_verified, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (code) DO NOTHING`,
      [
        p.code,
        p.ar,
        p.en,
        p.fr,
        p.direction,
        p.adapterKey,
        p.countries,
        p.currencies,
        p.feeFixed,
        p.feePct,
        p.minAmt,
        p.maxAmt,
        p.verified,
        p.active,
      ]
    );
  }
}

async function seed(): Promise<void> {
  const pool = new Pool({ connectionString: ENV.DATABASE_URL });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    for (const c of CURRENCIES) {
      await client.query(
        `INSERT INTO currencies (code, name_ar, name_en, name_fr, symbol_ar, symbol_latin, decimal_places, rate_per_usd)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (code) DO UPDATE SET
           name_ar = EXCLUDED.name_ar,
           name_en = EXCLUDED.name_en,
           name_fr = EXCLUDED.name_fr,
           symbol_ar = EXCLUDED.symbol_ar,
           symbol_latin = EXCLUDED.symbol_latin,
           decimal_places = EXCLUDED.decimal_places`,
        [c.code, c.nameAr, c.nameEn, c.nameFr, c.symAr, c.symLat, c.dec, c.rate]
      );
    }

    for (const country of COUNTRIES) {
      await client.query(
        `INSERT INTO countries (code, name_ar, name_en, name_fr, default_currency_code, dial_code, min_withdrawal_minor, default_shipping_fee_minor)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (code) DO NOTHING`,
        [
          country.code,
          country.nameAr,
          country.nameEn,
          country.nameFr,
          country.curr,
          country.dial,
          country.minWd,
          country.ship,
        ]
      );
    }

    for (const acc of SYSTEM_ACCOUNTS) {
      await client.query(
        `INSERT INTO ledger_accounts (code, owner_type, owner_id, account_type, bucket, currency_code)
         VALUES ($1, 'system', NULL, $2, $3, 'USD')
         ON CONFLICT (code) DO NOTHING`,
        [acc.code, acc.accountType, acc.bucket]
      );
    }

    for (const r of ROLES) {
      const roleRes = await client.query<{ id: string }>(
        `INSERT INTO admin_roles (code, name_ar, name_en, is_system_role)
         VALUES ($1, $2, $3, true)
         ON CONFLICT (code) DO UPDATE SET name_ar = EXCLUDED.name_ar, name_en = EXCLUDED.name_en
         RETURNING id`,
        [r.code, r.nameAr, r.nameEn]
      );
      const roleId = roleRes.rows[0].id;
      for (const perm of r.perms) {
        await client.query(
          `INSERT INTO admin_permissions (role_id, permission_key)
           VALUES ($1, $2) ON CONFLICT (role_id, permission_key) DO NOTHING`,
          [roleId, perm]
        );
      }
    }

    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      await client.query(
        `INSERT INTO system_settings (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO NOTHING`,
        [k, JSON.stringify(v)]
      );
    }

    await seedPhase2Catalog(client);
    await seedPhase5Payments(client);

    await client.query('COMMIT');
    console.log(
      `[seed] Seeded ${CURRENCIES.length} currencies, ${COUNTRIES.length} countries, ${SYSTEM_ACCOUNTS.length} system ledger accounts, ${ROLES.length} RBAC roles, Phase 2 catalog, and Phase 5 country payment providers.`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('[seed] Failed:', err);
  process.exit(1);
});
