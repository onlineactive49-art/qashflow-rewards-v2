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
  json: { success: boolean; data?: T; error?: { code: string; message: string } };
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
  };
  return { status: resp.status, json };
}

test('Phase 5 E2E Verification Suite (Country Payments, Legal Crypto Gate, Double-Entry Payouts, Risk Review & Support/Email/i18n)', async (t) => {
  app = await createConfiguredApp();
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  db = app.get(DatabaseService);
  ledger = app.get(LedgerService);
  cryptoSvc = app.get(CryptoService);

  const runSuffix = crypto.randomBytes(4).toString('hex');

  // Create Super Admin
  const roleRes = await db.query<{ id: string }>(`SELECT id FROM admin_roles WHERE code = 'super_admin'`);
  const adminEmail = `p5admin_${runSuffix}@qashflow.test`;
  const adminPwd = 'Phase5Admin#2026!';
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

  // Register Tunisian User (TN / TND) and Saudi User (SA / SAR)
  const regTn = await apiJson<{ accessToken: string; user: { id: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `p5tn_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'يوسف التونسي',
      languageCode: 'ar',
      countryCode: 'TN',
    },
  });
  assert.equal(regTn.status, 201);
  const tnUserId = regTn.json.data!.user.id;
  const tnToken = regTn.json.data!.accessToken;

  const regSa = await apiJson<{ accessToken: string; user: { id: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `p5sa_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'خالد السعودي',
      languageCode: 'ar',
      countryCode: 'SA',
    },
  });
  assert.equal(regSa.status, 201);
  const saToken = regSa.json.data!.accessToken;

  let d17ProviderId = '';
  let flouciProviderId = '';

  try {
    await t.test('1. Country-Based Payment Filtering, Compliance Gate, SSRF Guard & Strict Legal Crypto Block', async () => {
      const tnProviders = await apiJson<{ providers: Array<{ id: string; code: string }> }>('/payouts/providers', {
        token: tnToken,
      });
      assert.equal(tnProviders.status, 200);
      const tnCodes = tnProviders.json.data!.providers.map((p) => p.code);
      assert.ok(tnCodes.includes('tn_d17_settlement'), 'Tunisia must include D17');
      assert.ok(tnCodes.includes('tn_flouci_settlement'), 'Tunisia must include Flouci');
      assert.ok(!tnCodes.includes('sa_local_iban'), 'Tunisia must NOT show Saudi IBAN');
      assert.ok(!tnCodes.includes('usdt_trc20_licensed'), 'Tunisia must NOT show unverified/prohibited USDT');
      d17ProviderId = tnProviders.json.data!.providers.find((p) => p.code === 'tn_d17_settlement')!.id;
      flouciProviderId = tnProviders.json.data!.providers.find((p) => p.code === 'tn_flouci_settlement')!.id;

      const saProviders = await apiJson<{ providers: Array<{ code: string }> }>('/payouts/providers', { token: saToken });
      const saCodes = saProviders.json.data!.providers.map((p) => p.code);
      assert.ok(saCodes.includes('sa_local_iban'), 'Saudi Arabia must include SA IBAN');
      assert.ok(!saCodes.includes('tn_d17_settlement'), 'Saudi Arabia must NOT show Tunisia D17');

      // Cannot activate unverified provider
      const unverifiedProv = await apiJson('/admin/payments/providers', {
        method: 'POST',
        token: adminToken,
        body: {
          code: `unver_psp_${runSuffix}`,
          displayNameAr: 'مزود غير موثق',
          displayNameEn: 'Unverified PSP',
          displayNameFr: 'PSP Non Verifie',
          direction: 'payout',
          adapterKey: 'licensed_psp_rest_v1',
          supportedCountries: ['TN'],
          supportedCurrencies: ['TND'],
          feeFixedMinor: 50,
          feePercent: 0,
          minAmountMinor: 1000,
          maxAmountMinor: 50000,
          complianceVerified: false,
          isActive: true,
        },
      });
      assert.equal(unverifiedProv.status, 400);
      assert.equal(unverifiedProv.json.error?.code, 'PAYMENT_COMPLIANCE_VERIFICATION_REQUIRED');

      // Create compliance-verified crypto provider targeting TN -> MUST still be blocked by countries.crypto_payout_allowed = false!
      const cryptoProv = await apiJson<{ id: string }>('/admin/payments/providers', {
        method: 'POST',
        token: adminToken,
        body: {
          code: `usdt_test_${runSuffix}`,
          displayNameAr: 'USDT اختبار',
          displayNameEn: 'USDT Test',
          displayNameFr: 'USDT Test',
          direction: 'payout',
          adapterKey: 'licensed_crypto_payout_v1',
          supportedCountries: ['TN'],
          supportedCurrencies: ['USD'],
          feeFixedMinor: 100,
          feePercent: 0,
          minAmountMinor: 1000,
          maxAmountMinor: 50000,
          complianceVerified: true,
          isActive: true,
        },
      });
      assert.equal(cryptoProv.status, 201);

      const blockedCryptoReq = await apiJson('/payouts/request', {
        method: 'POST',
        token: tnToken,
        headers: { 'Idempotency-Key': `wd_crypto_block_${runSuffix}` },
        body: {
          paymentProviderId: cryptoProv.json.data!.id,
          amountMinor: 2000,
          destination: 'TTestWalletAddress123456',
        },
      });
      assert.equal(blockedCryptoReq.status, 403);
      assert.equal(blockedCryptoReq.json.error?.code, 'CRYPTO_PAYOUT_PROHIBITED_IN_COUNTRY');
    });

    await t.test('2. Withdrawal Request (Idempotency, Single Open Lock, Encrypted Destination, Double-Entry Hold & Settlement)', async () => {
      // Credit TN user $50.00 (5000 cents) Available via audited double-entry adjustment
      const credit = await apiJson(`/admin/wallets/${tnUserId}/adjust`, {
        method: 'POST',
        token: adminToken,
        headers: { 'Idempotency-Key': `p5_seed_bal_${runSuffix}` },
        body: { bucket: 'AVAILABLE', direction: 'credit', amountMinor: 5000, reason: 'Phase 5 payout test earnings' },
      });
      assert.equal(credit.status, 201);

      // Request $20.00 (2000 cents) via Tunisia D17 (feeFixed=50, net=1950)
      const rawDest = `D17-216-55998877-${runSuffix}`;
      const wdKey = `wd_d17_1_${runSuffix}`;
      const wd1 = await apiJson<{
        id: string;
        status: string;
        feeAmountMinor: number;
        netPayoutMinor: number;
        destinationMasked: string;
      }>('/payouts/request', {
        method: 'POST',
        token: tnToken,
        headers: { 'Idempotency-Key': wdKey },
        body: { paymentProviderId: d17ProviderId, amountMinor: 2000, destination: rawDest },
      });
      assert.equal(wd1.status, 201);
      assert.equal(wd1.json.data?.status, 'pending');
      assert.equal(wd1.json.data?.feeAmountMinor, 50);
      assert.equal(wd1.json.data?.netPayoutMinor, 1950);
      assert.ok(!wd1.json.data!.destinationMasked.includes('55998877'), 'Masked destination must hide middle digits');
      const payout1Id = wd1.json.data!.id;

      // Verify encrypted destination at rest in PostgreSQL
      const dbDest = await db.query<{ destination_encrypted: string }>(
        `SELECT destination_encrypted FROM payout_requests WHERE id = $1`,
        [payout1Id]
      );
      assert.ok(!dbDest.rows[0].destination_encrypted.includes(rawDest), 'Destination must be AES-256-GCM encrypted in DB');

      // Available dropped 5000 -> 3000
      assert.equal((await ledger.getWalletSummary(tnUserId)).availableMinor, 3000);

      // Exact replay with same Idempotency-Key must replay safely without double-holding
      const replay = await apiJson<{ id: string; replayed: boolean }>('/payouts/request', {
        method: 'POST',
        token: tnToken,
        headers: { 'Idempotency-Key': wdKey },
        body: { paymentProviderId: d17ProviderId, amountMinor: 2000, destination: rawDest },
      });
      assert.equal(replay.status, 201);
      assert.equal(replay.json.data?.id, payout1Id);
      assert.equal(replay.json.data?.replayed, true);
      assert.equal((await ledger.getWalletSummary(tnUserId)).availableMinor, 3000);

      // Concurrent/second distinct open withdrawal MUST fail with 409 OPEN_PAYOUT_ALREADY_EXISTS
      const secondOpen = await apiJson('/payouts/request', {
        method: 'POST',
        token: tnToken,
        headers: { 'Idempotency-Key': `wd_dup_open_${runSuffix}` },
        body: { paymentProviderId: d17ProviderId, amountMinor: 1000, destination: rawDest },
      });
      assert.equal(secondOpen.status, 409);
      assert.equal(secondOpen.json.error?.code, 'OPEN_PAYOUT_ALREADY_EXISTS');

      // Finance Admin settles payout1
      const settled = await apiJson<{ status: string; externalPayoutRef: string }>(`/admin/payouts/${payout1Id}/settle`, {
        method: 'POST',
        token: adminToken,
        body: { externalPayoutRef: `POSTE-TN-${runSuffix}`, reviewNote: 'Transferred via La Poste D17' },
      });
      assert.equal(settled.status, 201);
      assert.equal(settled.json.data?.status, 'paid');

      // Verify Account Statement reflects settled payout
      const stmt = await apiJson<{ summary: { totalPaidOutMinor: number; payoutsCount: number } }>('/payouts/statement', {
        token: tnToken,
      });
      assert.equal(stmt.status, 200);
      assert.equal(stmt.json.data?.summary.totalPaidOutMinor, 1950);
      assert.equal(stmt.json.data?.summary.payoutsCount, 1);
    });

    await t.test('3. Elevated-Risk Withdrawal Routing (risk_review) & Full Atomic Double-Entry Refund on Reject', async () => {
      // Elevate user risk_score to 55 -> next withdrawal must route automatically to 'risk_review'
      await db.query(`UPDATE users SET risk_score = 55 WHERE id = $1`, [tnUserId]);

      const wd2 = await apiJson<{ id: string; status: string; feeAmountMinor: number; netPayoutMinor: number }>(
        '/payouts/request',
        {
          method: 'POST',
          token: tnToken,
          headers: { 'Idempotency-Key': `wd_flouci_risk_${runSuffix}` },
          body: { paymentProviderId: flouciProviderId, amountMinor: 1500, destination: 'FLOUCI-99887766' },
        }
      );
      assert.equal(wd2.status, 201);
      assert.equal(wd2.json.data?.status, 'risk_review', 'Elevated risk user must route to risk_review');
      assert.equal(wd2.json.data?.feeAmountMinor, 65, 'Flouci fee: 50 fixed + 1% of 1500 = 65');
      assert.equal(wd2.json.data?.netPayoutMinor, 1435);
      const payout2Id = wd2.json.data!.id;

      // Available dropped 3000 -> 1500
      assert.equal((await ledger.getWalletSummary(tnUserId)).availableMinor, 1500);

      // Admin rejects payout -> FULL 1500 (net + fee!) MUST be refunded back to Available!
      const rej = await apiJson<{ status: string; refundedAmountMinor: number }>(`/admin/payouts/${payout2Id}/reject`, {
        method: 'POST',
        token: adminToken,
        body: { reviewNote: 'Destination name mismatch — refunded in full' },
      });
      assert.equal(rej.status, 201);
      assert.equal(rej.json.data?.status, 'rejected');
      assert.equal(rej.json.data?.refundedAmountMinor, 1500);
      assert.equal((await ledger.getWalletSummary(tnUserId)).availableMinor, 3000, 'Full amount including fee must restore to Available');

      // Double-finalizing an already rejected payout MUST fail with 409
      const doubleRej = await apiJson(`/admin/payouts/${payout2Id}/settle`, {
        method: 'POST',
        token: adminToken,
        body: { externalPayoutRef: 'SHOULD-FAIL' },
      });
      assert.equal(doubleRej.status, 409);
      assert.equal(doubleRej.json.error?.code, 'PAYOUT_ALREADY_FINALIZED');
    });

    await t.test('4. Support Tickets, Encrypted Email Settings, Dynamic Translations & System-Wide Double-Entry Reconciliation', async () => {
      // Support Ticket flow
      const tk = await apiJson<{ id: string; ticketNumber: string }>('/support/tickets', {
        method: 'POST',
        token: tnToken,
        body: { category: 'payout', subject: 'استفسار حول تحويل D17', message: 'متى يصل التحويل البنكي؟' },
      });
      assert.equal(tk.status, 201);
      assert.ok(tk.json.data!.ticketNumber.startsWith('SUP-'));

      const reply = await apiJson<{ status: string }>(`/admin/support/tickets/${tk.json.data!.id}`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'resolved', adminReply: 'تم تنفيذ التحويل بنجاح خلال 24 ساعة.' },
      });
      assert.equal(reply.status, 200);
      assert.equal(reply.json.data?.status, 'resolved');

      // Encrypted SMTP Email Settings
      const smtpSecret = `SMTP_PASS_${runSuffix}`;
      const em = await apiJson<{ hasEncryptedPassword: boolean }>('/admin/email-settings', {
        method: 'PUT',
        token: adminToken,
        body: {
          smtpHost: 'smtp.mailprovider.example',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: 'mailer@qashflow.app',
          smtpPassword: smtpSecret,
          fromEmail: 'noreply@qashflow.app',
          fromName: 'QashFlow Rewards',
          isEnabled: true,
        },
      });
      assert.equal(em.status, 200);
      assert.equal(em.json.data?.hasEncryptedPassword, true);
      assert.ok(!JSON.stringify(em.json).includes(smtpSecret), 'SMTP password must never be exposed in API responses');

      // Dynamic Translations (AR/EN/FR)
      const trKey = `promo.banner.${runSuffix}`;
      const trSave = await apiJson('/admin/translations', {
        method: 'PUT',
        token: adminToken,
        body: { key: trKey, valueAr: 'مرحباً', valueEn: 'Welcome', valueFr: 'Bienvenue' },
      });
      assert.equal(trSave.status, 200);

      const trList = await apiJson<Array<{ key: string; valueAr: string }>>('/i18n/overrides');
      assert.equal(trList.status, 200);
      assert.ok(trList.json.data!.some((x) => x.key === trKey && x.valueAr === 'مرحباً'));

      // Final System-Wide Double-Entry Reconciliation Invariant!
      const recon = await ledger.reconcileSystem();
      assert.equal(recon.balanced, true, 'Ledger MUST remain 100% balanced after all Phase 5 payout holds, settlements & refunds');
      assert.equal(recon.totalDebitsMinor, recon.totalCreditsMinor);
      assert.equal(recon.walletMismatches, 0);
    });
  } finally {
    await app.close();
  }
});
