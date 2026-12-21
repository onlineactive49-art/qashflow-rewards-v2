import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { createConfiguredApp } from '../main';
import { CryptoService } from '../common/crypto/crypto.module';
import { DatabaseService } from '../common/db/database.module';
import { LedgerService } from '../modules/ledger/ledger.module';

let app: INestApplication;
let baseUrl: string;
let db: DatabaseService;
let ledger: LedgerService;
let cryptoSvc: CryptoService;

async function apiJson<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{
  status: number;
  json: { success: boolean; data?: T; error?: { code: string; message: string }; meta?: unknown };
}> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers || {}),
  };
  const resp = await fetch(`${baseUrl}/api/v1${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await resp.json()) as {
    success: boolean;
    data?: T;
    error?: { code: string; message: string };
    meta?: unknown;
  };
  return { status: resp.status, json };
}

test('Phase 2 E2E Verification Suite (Commerce, Suppliers, Affiliate Storefronts, Private Vault & Multi-Level Commission Engine)', async (t) => {
  app = await createConfiguredApp();
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  db = app.get(DatabaseService);
  ledger = app.get(LedgerService);
  cryptoSvc = app.get(CryptoService);

  const runSuffix = crypto.randomBytes(4).toString('hex');

  // Provision a fresh Super Admin for this test run
  const roleRes = await db.query<{ id: string }>(`SELECT id FROM admin_roles WHERE code = 'super_admin'`);
  const adminEmail = `p2admin_${runSuffix}@qashflow.test`;
  const adminPwd = 'Phase2Admin#2026!';
  await db.query(
    `INSERT INTO admin_users (email, password_hash, role_id, is_active) VALUES ($1,$2,$3,true)`,
    [adminEmail, cryptoSvc.hashPassword(adminPwd), roleRes.rows[0].id]
  );
  const adminLogin = await apiJson<{ accessToken: string }>('/auth/admin/login', {
    method: 'POST',
    body: { email: adminEmail, password: adminPwd },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.json.data!.accessToken;

  // Create 3-level hierarchy: GrandSponsor (L2) -> Sponsor (L1) -> Seller
  const regL2 = await apiJson<{ accessToken: string; user: { id: string; referralCode: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `l2_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'القائد المستوى الثاني',
      languageCode: 'ar',
      countryCode: 'TN',
    },
  });
  assert.equal(regL2.status, 201);
  const l2Id = regL2.json.data!.user.id;
  const l2Code = regL2.json.data!.user.referralCode;

  const regL1 = await apiJson<{ accessToken: string; user: { id: string; referralCode: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `l1_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'الداعي المباشر',
      languageCode: 'ar',
      countryCode: 'SA',
      referralCode: l2Code,
    },
  });
  assert.equal(regL1.status, 201);
  const l1Id = regL1.json.data!.user.id;
  const l1Code = regL1.json.data!.user.referralCode;

  const regSeller = await apiJson<{ accessToken: string; user: { id: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `seller_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'المسوّق النشط',
      languageCode: 'ar',
      countryCode: 'TN',
      referralCode: l1Code,
    },
  });
  assert.equal(regSeller.status, 201);
  const sellerId = regSeller.json.data!.user.id;
  const sellerToken = regSeller.json.data!.accessToken;

  let supplierId = '';
  let physicalProductId = '';
  let physicalSlug = '';
  let digitalProductId = '';
  let digitalSlug = '';
  let digitalExpectedBytes = Buffer.from('');
  let digitalExpectedSha256 = '';
  let serviceId = '';
  let serviceSlug = '';

  let physAffCode = '';
  let digAffCode = '';
  let srvAffCode = '';

  try {
    await t.test('1. Suppliers (encrypted API creds + SSRF block), Catalog Creation & Fake-Engagement Policy Guard', async () => {
      // Zero signup bonus verified across 3 levels
      const [wL2, wL1, wSeller] = await Promise.all([
        ledger.getWalletSummary(l2Id),
        ledger.getWalletSummary(l1Id),
        ledger.getWalletSummary(sellerId),
      ]);
      assert.equal(wL2.availableMinor + wL2.pendingMinor, 0);
      assert.equal(wL1.availableMinor + wL1.pendingMinor, 0);
      assert.equal(wSeller.availableMinor + wSeller.pendingMinor, 0);

      // Create external supplier & approve
      const supRes = await apiJson<{ id: string }>('/admin/suppliers', {
        method: 'POST',
        token: adminToken,
        body: {
          code: `sup_ext_${runSuffix}`,
          name: 'Maghreb Express Supplier',
          supplierType: 'external_api',
          domainScope: 'mixed',
          supportedCountries: ['TN', 'SA', 'AE', 'MA'],
        },
      });
      assert.equal(supRes.status, 201);
      supplierId = supRes.json.data!.id;

      // Approve supplier
      const appr = await apiJson(`/admin/suppliers/${supplierId}/approval`, {
        method: 'PATCH',
        token: adminToken,
        body: { approvalStatus: 'approved' },
      });
      assert.equal(appr.status, 200);

      // Save encrypted API credentials & verify SSRF guard rejects private metadata host
      const intRes = await apiJson<{ id: string }>(`/admin/suppliers/${supplierId}/integrations`, {
        method: 'POST',
        token: adminToken,
        body: {
          adapterKey: 'generic_rest_v1',
          baseUrl: 'https://169.254.169.254/latest/meta-data',
          authType: 'api_key',
          credentials: { apiKey: `SUPER_SECRET_KEY_${runSuffix}` },
        },
      });
      assert.equal(intRes.status, 201);
      const integrationId = intRes.json.data!.id;

      // Confirm secret is encrypted at rest in DB
      const dbInt = await db.query<{ credentials_encrypted: string }>(
        `SELECT credentials_encrypted FROM supplier_integrations WHERE id = $1`,
        [integrationId]
      );
      assert.ok(!dbInt.rows[0].credentials_encrypted.includes(`SUPER_SECRET_KEY_${runSuffix}`));

      // Test connection must fail SSRF guard cleanly
      const testConn = await apiJson<{ ok: boolean; message: string }>(`/admin/suppliers/integrations/${integrationId}/test`, {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(testConn.status, 201);
      assert.equal(testConn.json.data?.ok, false);
      assert.match(testConn.json.data?.message || '', /Blocked private/i);

      // Fetch categories
      const cats = await apiJson<Array<{ id: string; catalogType: string }>>('/catalog/categories');
      assert.equal(cats.status, 200);
      const physCatId = cats.json.data!.find((c) => c.catalogType === 'physical')!.id;
      const digCatId = cats.json.data!.find((c) => c.catalogType === 'digital')!.id;
      const srvCatId = cats.json.data!.find((c) => c.catalogType === 'service')!.id;

      // Create Physical COD Product: cost=$10 (1000), price=$30 (3000), grossMargin=$20 (2000), sellerComm=$6 (600)
      // Remaining referralBaseMargin = $20 - $6 = $14 (1400) -> L1 (10%) = 140, L2 (5%) = 70
      physicalSlug = `cod-watch-${runSuffix}`;
      const pRes = await apiJson<{ id: string }>('/admin/products/physical', {
        method: 'POST',
        token: adminToken,
        body: {
          sku: `SKU-PHY-${runSuffix}`,
          slug: physicalSlug,
          supplierId,
          categoryId: physCatId,
          titleAr: 'ساعة ذكية اختبارية',
          titleEn: 'Test Smart Watch',
          titleFr: 'Montre Test',
          descriptionAr: 'وصف المنتج الاختباري',
          descriptionEn: 'Test product description',
          descriptionFr: 'Description test',
          supplierCostMinor: 1000,
          sellingPriceMinor: 3000,
          affiliateCommissionType: 'fixed',
          affiliateCommissionValue: 600,
          stockQuantity: 10,
          availableCountries: ['TN', 'SA', 'AE'],
        },
      });
      assert.equal(pRes.status, 201);
      physicalProductId = pRes.json.data!.id;

      // Verify public country filter works without PostgreSQL CHAR(2)[] casting errors
      const tnList = await apiJson<Array<{ id: string; displayCurrency: string }>>(
        '/catalog/physical?country=TN&currency=TND&lang=ar'
      );
      assert.equal(tnList.status, 200);
      assert.ok(tnList.json.data!.some((p) => p.id === physicalProductId && p.displayCurrency === 'TND'));

      // Create Digital Product with real private vault payload & maxDownloads = 2
      digitalExpectedBytes = Buffer.from(`QASHFLOW-SECRET-EBOOK-${runSuffix}-CONTENT`, 'utf8');
      digitalExpectedSha256 = crypto.createHash('sha256').update(digitalExpectedBytes).digest('hex');
      digitalSlug = `dig-ebook-${runSuffix}`;
      const dRes = await apiJson<{ id: string; fileSha256: string }>('/admin/products/digital', {
        method: 'POST',
        token: adminToken,
        body: {
          sku: `SKU-DIG-${runSuffix}`,
          slug: digitalSlug,
          supplierId,
          categoryId: digCatId,
          titleAr: 'كتاب التجارة الرقمية',
          titleEn: 'Digital Commerce Ebook',
          titleFr: 'Ebook Commerce',
          descriptionAr: 'ملف رقمي محمي',
          descriptionEn: 'Protected digital asset',
          descriptionFr: 'Fichier protege',
          digitalCategory: 'ebook',
          deliveryMode: 's3_file',
          fileName: 'guide.txt',
          fileBase64: digitalExpectedBytes.toString('base64'),
          maxDownloads: 2,
          supplierCostMinor: 200,
          sellingPriceMinor: 2200,
          affiliateCommissionType: 'fixed',
          affiliateCommissionValue: 500,
          availableCountries: ['TN', 'SA', 'AE'],
        },
      });
      assert.equal(dRes.status, 201);
      assert.equal(dRes.json.data?.fileSha256, digitalExpectedSha256);
      digitalProductId = dRes.json.data!.id;

      // Policy Blocklist Test: Fake-engagement SMM panel service MUST be rejected with 400
      const bannedSrv = await apiJson('/admin/services', {
        method: 'POST',
        token: adminToken,
        body: {
          slug: `bad-smm-${runSuffix}`,
          supplierId,
          categoryId: srvCatId,
          titleAr: 'زيادة متابعين وهميين انستغرام',
          titleEn: 'Buy Fake Followers SMM Panel',
          titleFr: 'Acheter faux abonnes',
          descriptionAr: 'رشق متابعين',
          descriptionEn: 'Fake likes and followers',
          descriptionFr: 'Faux likes',
          providerCostMinor: 100,
          sellingPriceMinor: 500,
          affiliateCommissionMinor: 100,
          deliveryTimeHours: 24,
          complianceApproved: true,
        },
      });
      assert.equal(bannedSrv.status, 400);
      assert.equal(bannedSrv.json.error?.code, 'PROHIBITED_SERVICE_POLICY_VIOLATION');

      // Create Legitimate Compliant Digital Service
      serviceSlug = `seo-audit-${runSuffix}`;
      const goodSrv = await apiJson<{ id: string }>('/admin/services', {
        method: 'POST',
        token: adminToken,
        body: {
          slug: serviceSlug,
          supplierId,
          categoryId: srvCatId,
          titleAr: 'تدقيق سيو احترافي',
          titleEn: 'Professional Technical SEO Audit',
          titleFr: 'Audit SEO Technique',
          descriptionAr: 'فحص شامل للموقع وسرعة التحميل',
          descriptionEn: 'Full storefront technical SEO review',
          descriptionFr: 'Audit SEO complet',
          providerCostMinor: 2000,
          sellingPriceMinor: 6000,
          affiliateCommissionMinor: 1000,
          deliveryTimeHours: 48,
          complianceApproved: true,
        },
      });
      assert.equal(goodSrv.status, 201);
      serviceId = goodSrv.json.data!.id;
    });

    await t.test('2. Affiliate Link Generation & Public Storefront Click Attribution', async () => {
      const [lPhys, lDig, lSrv] = await Promise.all([
        apiJson<{ code: string; storefrontPath: string }>('/affiliate/links', {
          method: 'POST',
          token: sellerToken,
          body: { targetType: 'product', productId: physicalProductId, customHeadline: 'عرض خاص لتونس' },
        }),
        apiJson<{ code: string }>('/affiliate/links', {
          method: 'POST',
          token: sellerToken,
          body: { targetType: 'product', productId: digitalProductId },
        }),
        apiJson<{ code: string }>('/affiliate/links', {
          method: 'POST',
          token: sellerToken,
          body: { targetType: 'service', serviceId },
        }),
      ]);
      assert.equal(lPhys.status, 201);
      assert.equal(lDig.status, 201);
      assert.equal(lSrv.status, 201);
      physAffCode = lPhys.json.data!.code;
      digAffCode = lDig.json.data!.code;
      srvAffCode = lSrv.json.data!.code;

      const sf1 = await apiJson<{ affiliateLink: { clicksCount: number }; geo: { currency: { code: string } } }>(
        `/storefront/${physAffCode}/${physicalSlug}?country=TN&lang=ar`
      );
      assert.equal(sf1.status, 200);
      assert.equal(sf1.json.data?.affiliateLink.clicksCount, 1);
      assert.equal(sf1.json.data?.geo.currency.code, 'TND');
    });

    await t.test('3. Physical COD Order -> Idempotency -> Zero Pre-Delivery Commission -> Delivered -> Clear to Available', async () => {
      const idemKey = `cod_ord1_${runSuffix}`;
      const payload = {
        productId: physicalProductId,
        quantity: 2,
        countryCode: 'TN',
        customerName: 'كريم بن علي',
        customerPhone: '+21622112233',
        customerCity: 'تونس العاصمة',
        customerAddress: 'شارع الحبيب بورقيبة 12',
        affiliateLinkCode: physAffCode,
      };
      const ord1 = await apiJson<{ id: string; orderNumber: string; orderStatus: string }>('/orders/physical', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: payload,
      });
      assert.equal(ord1.status, 201);
      const orderId = ord1.json.data!.id;
      const orderNumber = ord1.json.data!.orderNumber;

      // Replay exact same Idempotency-Key -> must return same order & NOT decrement stock twice!
      const replay = await apiJson<{ id: string; replayed: boolean }>('/orders/physical', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: payload,
      });
      assert.equal(replay.status, 201);
      assert.equal(replay.json.data?.id, orderId);
      assert.equal(replay.json.data?.replayed, true);

      const stockAfterOrder = await db.query<{ stock_quantity: number }>(
        `SELECT stock_quantity FROM products WHERE id = $1`,
        [physicalProductId]
      );
      assert.equal(stockAfterOrder.rows[0].stock_quantity, 8, 'Stock must decrement once from 10 to 8');

      // ZERO commission before delivery!
      const wBefore = await ledger.getWalletSummary(sellerId);
      assert.equal(wBefore.pendingMinor, 0);
      assert.equal(wBefore.availableMinor, 0);

      // Attach shipment & verify public order tracker
      const ship = await apiJson<{ orderStatus: string }>(`/admin/orders/${orderId}/shipment`, {
        method: 'POST',
        token: adminToken,
        body: { carrierName: 'Aramex TN', trackingNumber: `ARMX-${runSuffix}`, shipmentStatus: 'in_transit' },
      });
      assert.equal(ship.status, 201);
      assert.equal(ship.json.data?.orderStatus, 'shipped');

      const track = await apiJson<{ orderStatus: string; shipment: { trackingNumber: string } }>(
        `/orders/track/${orderNumber}`
      );
      assert.equal(track.status, 200);
      assert.equal(track.json.data?.orderStatus, 'shipped');
      assert.equal(track.json.data?.shipment.trackingNumber, `ARMX-${runSuffix}`);

      // Mark Delivered -> Seller gets 1200 pending ($12), Referral base margin = 4000 - 1200 = 2800 -> L1 gets 280 (10%), L2 gets 140 (5%)
      const deliv = await apiJson(`/admin/orders/${orderId}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'delivered' },
      });
      assert.equal(deliv.status, 200);

      const [wSellerPend, wL1Pend, wL2Pend] = await Promise.all([
        ledger.getWalletSummary(sellerId),
        ledger.getWalletSummary(l1Id),
        ledger.getWalletSummary(l2Id),
      ]);
      assert.equal(wSellerPend.pendingMinor, 1200);
      assert.equal(wL1Pend.pendingMinor, 280);
      assert.equal(wL2Pend.pendingMinor, 140);

      // Clear commissions Pending -> Available
      const cleared = await apiJson(`/admin/commissions/clear/${orderId}`, {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(cleared.status, 201);

      const [wSellerAvail, wL1Avail, wL2Avail] = await Promise.all([
        ledger.getWalletSummary(sellerId),
        ledger.getWalletSummary(l1Id),
        ledger.getWalletSummary(l2Id),
      ]);
      assert.equal(wSellerAvail.availableMinor, 1200);
      assert.equal(wSellerAvail.pendingMinor, 0);
      assert.equal(wL1Avail.availableMinor, 280);
      assert.equal(wL1Avail.pendingMinor, 0);
      assert.equal(wL2Avail.availableMinor, 140);
      assert.equal(wL2Avail.pendingMinor, 0);
    });

    await t.test('4. Physical COD Return -> Stock Restoration & Atomic Multi-Level Reversal + Self-Purchase Block', async () => {
      // Order #2 (qty 1 -> stock 8 -> 7)
      const ord2 = await apiJson<{ id: string }>('/orders/physical', {
        method: 'POST',
        headers: { 'Idempotency-Key': `cod_ord2_${runSuffix}` },
        body: {
          productId: physicalProductId,
          quantity: 1,
          countryCode: 'SA',
          customerName: 'فهد العتيبي',
          customerPhone: '+966501112233',
          customerCity: 'الرياض',
          customerAddress: 'حي العليا',
          affiliateLinkCode: physAffCode,
        },
      });
      assert.equal(ord2.status, 201);
      const ord2Id = ord2.json.data!.id;

      // Deliver then Return
      await apiJson(`/admin/orders/${ord2Id}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'delivered' },
      });
      const wMid = await ledger.getWalletSummary(sellerId);
      assert.equal(wMid.pendingMinor, 600);

      const ret = await apiJson(`/admin/orders/${ord2Id}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'returned', reason: 'Customer refused parcel' },
      });
      assert.equal(ret.status, 200);

      const [wSellerAfterRet, wL1AfterRet, stockRestored] = await Promise.all([
        ledger.getWalletSummary(sellerId),
        ledger.getWalletSummary(l1Id),
        db.query<{ stock_quantity: number }>(`SELECT stock_quantity FROM products WHERE id = $1`, [physicalProductId]),
      ]);
      assert.equal(wSellerAfterRet.pendingMinor, 0, 'Pending must return to 0 after COD return');
      assert.equal(wSellerAfterRet.reversedMinor, 600, 'Reversed bucket must record 600');
      assert.equal(wL1AfterRet.pendingMinor, 0, 'L1 Pending must reverse atomically');
      assert.equal(wL1AfterRet.reversedMinor, 140, 'L1 Reversed must record 140');
      assert.equal(stockRestored.rows[0].stock_quantity, 8, 'Stock must be restored back to 8');

      // Self-purchase anti-fraud test: Seller buys via own link while logged in as buyer
      const selfOrd = await apiJson<{ id: string }>('/orders/physical', {
        method: 'POST',
        token: sellerToken,
        headers: { 'Idempotency-Key': `cod_self_${runSuffix}` },
        body: {
          productId: physicalProductId,
          quantity: 1,
          countryCode: 'TN',
          customerName: 'Self Buyer',
          customerPhone: '+21699887766',
          customerCity: 'Sfax',
          customerAddress: 'Test Street 1',
          affiliateLinkCode: physAffCode,
        },
      });
      assert.equal(selfOrd.status, 201);
      const selfDeliv = await apiJson<{ commissions: { posted: boolean; reason: string } }>(
        `/admin/orders/${selfOrd.json.data!.id}/status`,
        {
          method: 'PATCH',
          token: adminToken,
          body: { status: 'delivered' },
        }
      );
      assert.equal(selfDeliv.status, 200);
      assert.equal(selfDeliv.json.data?.commissions.posted, false);
      assert.equal(selfDeliv.json.data?.commissions.reason, 'SELF_PURCHASE_BLOCKED');

      const flagRes = await db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM fraud_flags WHERE entity_id = $1 AND rule_code = 'SELF_REFERRAL_SIGNAL'`,
        [selfOrd.json.data!.id]
      );
      assert.equal(Number(flagRes.rows[0].cnt), 1, 'Self-purchase must log SELF_REFERRAL_SIGNAL fraud flag');
    });

    await t.test('5. Digital Product Checkout -> Confirm Payment -> Private Vault SHA-256 Download -> Quota 410 & Refund Revocation 403', async () => {
      const digOrd = await apiJson<{ id: string; paymentStatus: string }>('/orders/digital/checkout', {
        method: 'POST',
        headers: { 'Idempotency-Key': `dig_ord1_${runSuffix}` },
        body: {
          productId: digitalProductId,
          countryCode: 'TN',
          customerName: 'مريم التونسية',
          customerPhone: '+21655443322',
          customerEmail: `buyer_${runSuffix}@example.com`,
          affiliateLinkCode: digAffCode,
        },
      });
      assert.equal(digOrd.status, 201);
      assert.equal(digOrd.json.data?.paymentStatus, 'unpaid');

      // Confirm online payment -> issues private token + posts Pending commissions
      const paid = await apiJson<{
        entitlements: Array<{ downloadToken: string; downloadPath: string; maxDownloads: number }>;
      }>(`/admin/orders/${digOrd.json.data!.id}/confirm-payment`, {
        method: 'POST',
        token: adminToken,
        body: { paymentReference: `GW-DIG-${runSuffix}` },
      });
      assert.equal(paid.status, 201);
      const token1 = paid.json.data!.entitlements[0].downloadToken;
      assert.ok(token1.length >= 32);

      // Download #1 -> 200 OK with exact SHA-256 & bytes
      const dl1 = await fetch(`${baseUrl}/api/v1/entitlements/${token1}/download`);
      assert.equal(dl1.status, 200);
      assert.equal(dl1.headers.get('x-content-sha256'), digitalExpectedSha256);
      assert.equal(dl1.headers.get('x-downloads-remaining'), '1');
      const buf1 = Buffer.from(await dl1.arrayBuffer());
      assert.deepEqual(buf1, digitalExpectedBytes);

      // Download #2 -> 200 OK, remaining 0
      const dl2 = await fetch(`${baseUrl}/api/v1/entitlements/${token1}/download`);
      assert.equal(dl2.status, 200);
      assert.equal(dl2.headers.get('x-downloads-remaining'), '0');

      // Download #3 -> 410 Gone (quota exceeded)
      const dl3 = await fetch(`${baseUrl}/api/v1/entitlements/${token1}/download`);
      assert.equal(dl3.status, 410);

      // Second digital order to test immediate Revocation (403) + Commission Reversal upon Refund
      const digOrd2 = await apiJson<{ id: string }>('/orders/digital/checkout', {
        method: 'POST',
        headers: { 'Idempotency-Key': `dig_ord2_${runSuffix}` },
        body: {
          productId: digitalProductId,
          countryCode: 'SA',
          customerName: 'عميل مسترجع',
          customerPhone: '+96655998877',
          customerEmail: `refund_${runSuffix}@example.com`,
          affiliateLinkCode: digAffCode,
        },
      });
      const paid2 = await apiJson<{ entitlements: Array<{ downloadToken: string }> }>(
        `/admin/orders/${digOrd2.json.data!.id}/confirm-payment`,
        {
          method: 'POST',
          token: adminToken,
          body: { paymentReference: `GW-DIG2-${runSuffix}` },
        }
      );
      const token2 = paid2.json.data!.entitlements[0].downloadToken;

      const refunded = await apiJson(`/admin/orders/${digOrd2.json.data!.id}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'refunded', reason: 'Within 7-day refund policy' },
      });
      assert.equal(refunded.status, 200);

      // Token must immediately be revoked (403 Forbidden)
      const dlRevoked = await fetch(`${baseUrl}/api/v1/entitlements/${token2}/download`);
      assert.equal(dlRevoked.status, 403);
    });

    await t.test('6. Digital Service Order (Payment Gate -> Completion -> Commission) & Full Ledger Reconciliation', async () => {
      const srvOrd = await apiJson<{ id: string }>('/orders/services/checkout', {
        method: 'POST',
        headers: { 'Idempotency-Key': `srv_ord_${runSuffix}` },
        body: {
          serviceId,
          countryCode: 'AE',
          customerName: 'شركة النخبة',
          customerPhone: '+971501234567',
          customerEmail: `agency_${runSuffix}@example.com`,
          serviceBrief: { websiteUrl: 'https://example-store.ae', targetCountries: 'AE,SA' },
          affiliateLinkCode: srvAffCode,
        },
      });
      assert.equal(srvOrd.status, 201);
      const srvOrdId = srvOrd.json.data!.id;

      // Completing BEFORE payment must be blocked (400)
      const prematureComplete = await apiJson(`/admin/orders/${srvOrdId}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'completed' },
      });
      assert.equal(prematureComplete.status, 400);
      assert.equal(prematureComplete.json.error?.code, 'PAYMENT_REQUIRED_BEFORE_COMPLETION');

      // Confirm payment -> processing (commission still waiting for completion)
      const srvPaid = await apiJson<{ orderStatus: string }>(`/admin/orders/${srvOrdId}/confirm-payment`, {
        method: 'POST',
        token: adminToken,
        body: { paymentReference: `GW-SRV-${runSuffix}` },
      });
      assert.equal(srvPaid.status, 201);
      assert.equal(srvPaid.json.data?.orderStatus, 'processing');

      const sellerBeforeSrv = await ledger.getWalletSummary(sellerId);

      // Mark service completed -> Seller gets +1000 pending ($10)
      const srvDone = await apiJson(`/admin/orders/${srvOrdId}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'completed' },
      });
      assert.equal(srvDone.status, 200);

      const sellerAfterSrv = await ledger.getWalletSummary(sellerId);
      assert.equal(sellerAfterSrv.pendingMinor - sellerBeforeSrv.pendingMinor, 1000);

      // Final System-Wide Double-Entry Reconciliation Invariant
      const recon = await ledger.reconcileSystem();
      assert.equal(recon.balanced, true, 'Ledger MUST remain 100% balanced after all Phase 2 commerce operations');
      assert.equal(recon.totalDebitsMinor, recon.totalCreditsMinor);
      assert.equal(recon.walletMismatches, 0);
    });
  } finally {
    await app.close();
  }
});
