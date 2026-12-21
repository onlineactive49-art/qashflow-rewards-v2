import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { createConfiguredApp } from '../main';
import { CryptoService } from '../common/crypto/crypto.module';
import { DatabaseService } from '../common/db/database.module';
import { LedgerService } from '../modules/ledger/ledger.module';
import { computeCpaPostbackHmac } from '../modules/cpa/cpa.module';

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

test('Phase 3 E2E Verification Suite (CPA Offerwall, HMAC Postbacks, Chargebacks, Ad Separation & Tracking Pixels)', async (t) => {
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
  const adminEmail = `p3admin_${runSuffix}@qashflow.test`;
  const adminPwd = 'Phase3Admin#2026!';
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

  // Create Sponsor (L1) -> User in SA & User in TN
  const regSponsor = await apiJson<{ accessToken: string; user: { id: string; referralCode: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `p3sponsor_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'راعي CPA',
      languageCode: 'ar',
      countryCode: 'TN',
    },
  });
  const sponsorId = regSponsor.json.data!.user.id;
  const sponsorCode = regSponsor.json.data!.user.referralCode;

  const regTnUser = await apiJson<{ accessToken: string; user: { id: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `p3tn_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'مستخدم تونس',
      languageCode: 'ar',
      countryCode: 'TN',
      referralCode: sponsorCode,
    },
  });
  const tnUserToken = regTnUser.json.data!.accessToken;

  const regSaUser = await apiJson<{ accessToken: string; user: { id: string } }>('/auth/register', {
    method: 'POST',
    body: {
      email: `p3sa_${runSuffix}@qashflow.test`,
      password: 'UserPass#2026',
      fullName: 'مستخدم السعودية',
      languageCode: 'ar',
      countryCode: 'SA',
      referralCode: sponsorCode,
    },
  });
  const saUserId = regSaUser.json.data!.user.id;
  const saUserToken = regSaUser.json.data!.accessToken;

  const networkSlug = `cpa_net_${runSuffix}`;
  const postbackSecret = `PB_SECRET_${runSuffix}_STRONG`;
  let networkId = '';
  let offerId = '';
  const externalOfferId = `EXT_OFF_${runSuffix}`;

  try {
    await t.test('1. CPA Network Incentive Policy Gate, Encrypted Secrets & Per-Country Offer Filtering', async () => {
      // Activating unverified network MUST fail
      const unverified = await apiJson('/admin/cpa/networks', {
        method: 'POST',
        token: adminToken,
        body: {
          slug: `unver_${runSuffix}`,
          name: 'Unverified CPA',
          integrationType: 'postback_only',
          apiKey: 'secret_api_key',
          postbackSecret: 'secret_pb_token',
          incentivePolicyVerified: false,
          isActive: true,
        },
      });
      assert.equal(unverified.status, 400);
      assert.equal(unverified.json.error?.code, 'INCENTIVE_POLICY_VERIFICATION_REQUIRED');

      // Create verified active CPA network
      const net = await apiJson<{ id: string }>('/admin/cpa/networks', {
        method: 'POST',
        token: adminToken,
        body: {
          slug: networkSlug,
          name: 'Verified MENA CPA',
          integrationType: 'postback_only',
          apiKey: `API_KEY_${runSuffix}`,
          postbackSecret,
          defaultUserSharePct: 50,
          incentivePolicyVerified: true,
          isActive: true,
        },
      });
      assert.equal(net.status, 201);
      networkId = net.json.data!.id;

      // Secrets must be encrypted in DB
      const dbNet = await db.query<{ api_key_encrypted: string; postback_secret_encrypted: string }>(
        `SELECT api_key_encrypted, postback_secret_encrypted FROM cpa_networks WHERE id = $1`,
        [networkId]
      );
      assert.ok(!dbNet.rows[0].api_key_encrypted.includes(`API_KEY_${runSuffix}`));
      assert.ok(!dbNet.rows[0].postback_secret_encrypted.includes(postbackSecret));

      // Reject offer with userRewardMinor >= grossPayoutMinor
      const badMargin = await apiJson('/admin/cpa/offers', {
        method: 'POST',
        token: adminToken,
        body: {
          networkId,
          externalOfferId: `BAD_${runSuffix}`,
          titleAr: 'عرض غير مربح',
          titleEn: 'Bad Margin Offer',
          titleFr: 'Mauvaise marge',
          instructionsAr: 'اختبار',
          instructionsEn: 'Test',
          instructionsFr: 'Test',
          category: 'app',
          platform: 'android',
          grossPayoutMinor: 200,
          userRewardMinor: 200,
          allowedCountries: ['TN', 'SA'],
          trackingUrlTemplate: 'https://partner.example/go?c={click_id}',
        },
      });
      assert.equal(badMargin.status, 400);
      assert.equal(badMargin.json.error?.code, 'INVALID_CPA_MARGIN');

      // Create valid offer: gross=500 ($5), userReward=250 ($2.50), platformMargin=250 ($2.50)
      const off = await apiJson<{ id: string; platformMarginMinor: number }>('/admin/cpa/offers', {
        method: 'POST',
        token: adminToken,
        body: {
          networkId,
          externalOfferId,
          titleAr: 'تثبيت تطبيق تسوق عربي',
          titleEn: 'Install MENA Shopping App',
          titleFr: 'Installer App Shopping',
          instructionsAr: 'قم بتثبيت التطبيق وفتحه',
          instructionsEn: 'Install and open app',
          instructionsFr: 'Installer et ouvrir',
          category: 'app_install',
          platform: 'android',
          grossPayoutMinor: 500,
          userRewardMinor: 250,
          allowedCountries: ['TN', 'SA'],
          trackingUrlTemplate: 'https://partner.example/click?cid={click_id}&uid={user_id}&oid={offer_id}&cc={country}',
          holdDays: 7,
        },
      });
      assert.equal(off.status, 201);
      assert.equal(off.json.data?.platformMarginMinor, 250);
      offerId = off.json.data!.id;

      // Visible to TN user initially
      const tnBefore = await apiJson<{ offers: Array<{ id: string }> }>('/cpa/offers', { token: tnUserToken });
      assert.equal(tnBefore.status, 200);
      assert.ok(tnBefore.json.data!.offers.some((o) => o.id === offerId));

      // Disable TN on this specific offer -> hidden for TN, still visible for SA!
      const disTn = await apiJson(`/admin/cpa/offers/${offerId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { disabledCountries: ['TN'] },
      });
      assert.equal(disTn.status, 200);

      const tnAfter = await apiJson<{ offers: Array<{ id: string }> }>('/cpa/offers', { token: tnUserToken });
      assert.ok(!tnAfter.json.data!.offers.some((o) => o.id === offerId), 'Offer disabled in TN must not appear to TN user');

      const saVisible = await apiJson<{ offers: Array<{ id: string }> }>('/cpa/offers', { token: saUserToken });
      assert.ok(saVisible.json.data!.offers.some((o) => o.id === offerId), 'Offer must remain visible to SA user');
    });

    let clickId = '';
    let conv1Id = '';

    await t.test('2. Click Tracking, HMAC Signature & IP Allowlist Rejection, Dedup & Approval to Available', async () => {
      const started = await apiJson<{ clickId: string; trackingUrl: string }>(`/cpa/offers/${offerId}/start`, {
        method: 'POST',
        token: saUserToken,
      });
      assert.equal(started.status, 201);
      clickId = started.json.data!.clickId;
      assert.ok(clickId.startsWith('clk_'));
      assert.ok(started.json.data!.trackingUrl.includes(clickId));

      // Forged signature MUST fail with 401
      const forged = await apiJson(`/webhooks/cpa/${networkSlug}`, {
        method: 'POST',
        body: {
          externalConversionId: `CONV1_${runSuffix}`,
          externalOfferId,
          clickId,
          grossPayoutMinor: 500,
          status: 'conversion',
          signature: 'deadbeef_invalid_signature',
        },
      });
      assert.equal(forged.status, 401);
      assert.equal(forged.json.error?.code, 'INVALID_WEBHOOK_SIGNATURE');

      // Test IP Allowlist enforcement
      await apiJson(`/admin/cpa/networks/${networkId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { allowedPostbackIps: ['203.0.113.99'] },
      });
      const validSig = computeCpaPostbackHmac(postbackSecret, {
        externalConversionId: `CONV1_${runSuffix}`,
        userId: saUserId,
        externalOfferId,
        grossPayoutMinor: 500,
        status: 'conversion',
      });
      const blockedIp = await apiJson(`/webhooks/cpa/${networkSlug}`, {
        method: 'POST',
        headers: { 'x-cpa-signature': validSig },
        body: {
          externalConversionId: `CONV1_${runSuffix}`,
          externalOfferId,
          clickId,
          grossPayoutMinor: 500,
          status: 'conversion',
        },
      });
      assert.equal(blockedIp.status, 403);
      assert.equal(blockedIp.json.error?.code, 'POSTBACK_IP_NOT_ALLOWED');

      // Allow local test IP (clear allowlist) and send valid signed POST postback
      await apiJson(`/admin/cpa/networks/${networkId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { allowedPostbackIps: [] },
      });

      const okPost = await apiJson<{ duplicate: boolean; conversionId: string; userRewardMinor: number }>(
        `/webhooks/cpa/${networkSlug}`,
        {
          method: 'POST',
          headers: { 'x-cpa-signature': validSig },
          body: {
            externalConversionId: `CONV1_${runSuffix}`,
            externalOfferId,
            clickId,
            grossPayoutMinor: 500,
            status: 'conversion',
          },
        }
      );
      assert.equal(okPost.status, 200);
      assert.equal(okPost.json.data?.duplicate, false);
      assert.equal(okPost.json.data?.userRewardMinor, 250);
      conv1Id = okPost.json.data!.conversionId;

      // Duplicate delivery via GET postback MUST NOT double-credit!
      const qs = new URLSearchParams({
        conversion_id: `CONV1_${runSuffix}`,
        offer_id: externalOfferId,
        click_id: clickId,
        payout_minor: '500',
        status: 'conversion',
        sig: validSig,
      });
      const dupGet = await apiJson<{ duplicate: boolean; conversionId: string }>(
        `/webhooks/cpa/${networkSlug}?${qs.toString()}`
      );
      assert.equal(dupGet.status, 200);
      assert.equal(dupGet.json.data?.duplicate, true);
      assert.equal(dupGet.json.data?.conversionId, conv1Id);

      // Verify Pending balances: SA User = 250, L1 Sponsor = 10% of 250 platformMargin = 25
      const [wUserPend, wSponsorPend] = await Promise.all([
        ledger.getWalletSummary(saUserId),
        ledger.getWalletSummary(sponsorId),
      ]);
      assert.equal(wUserPend.pendingMinor, 250);
      assert.equal(wSponsorPend.pendingMinor, 25);

      // Approve Conversion #1 -> Pending moves to Available atomically for User + L1 Sponsor
      const appr = await apiJson(`/admin/cpa/conversions/${conv1Id}/approve`, {
        method: 'POST',
        token: adminToken,
      });
      assert.equal(appr.status, 201);

      const [wUserAvail, wSponsorAvail] = await Promise.all([
        ledger.getWalletSummary(saUserId),
        ledger.getWalletSummary(sponsorId),
      ]);
      assert.equal(wUserAvail.availableMinor, 250);
      assert.equal(wUserAvail.pendingMinor, 0);
      assert.equal(wSponsorAvail.availableMinor, 25);
      assert.equal(wSponsorAvail.pendingMinor, 0);
    });

    await t.test('3. Atomic Chargeback Reversals (Pending Webhook + Post-Approval Clawback) & Fraud Flag Logging', async () => {
      // Conversion #2 arrives via GET postback -> stays Pending
      const conv2ExtId = `CONV2_${runSuffix}`;
      const sig2 = computeCpaPostbackHmac(postbackSecret, {
        externalConversionId: conv2ExtId,
        userId: saUserId,
        externalOfferId,
        grossPayoutMinor: 500,
        status: 'conversion',
      });
      const conv2Res = await apiJson<{ conversionId: string }>(
        `/webhooks/cpa/${networkSlug}?` +
          new URLSearchParams({
            conversion_id: conv2ExtId,
            offer_id: externalOfferId,
            user_id: saUserId,
            country: 'SA',
            payout_minor: '500',
            status: 'conversion',
            sig: sig2,
          }).toString()
      );
      assert.equal(conv2Res.status, 200);
      assert.equal((await ledger.getWalletSummary(saUserId)).pendingMinor, 250);
      assert.equal((await ledger.getWalletSummary(sponsorId)).pendingMinor, 25);

      // Network sends signed Chargeback postback for Conversion #2
      const cbSig2 = computeCpaPostbackHmac(postbackSecret, {
        externalConversionId: conv2ExtId,
        userId: saUserId,
        externalOfferId,
        grossPayoutMinor: 500,
        status: 'chargeback',
      });
      const cb2 = await apiJson<{ action: string; reversedMinor: number; reversedReferralsMinor: number }>(
        `/webhooks/cpa/${networkSlug}`,
        {
          method: 'POST',
          headers: { 'x-cpa-signature': cbSig2 },
          body: {
            externalConversionId: conv2ExtId,
            externalOfferId,
            userId: saUserId,
            grossPayoutMinor: 500,
            status: 'chargeback',
          },
        }
      );
      assert.equal(cb2.status, 200);
      assert.equal(cb2.json.data?.action, 'chargeback');
      assert.equal(cb2.json.data?.reversedMinor, 250);
      assert.equal(cb2.json.data?.reversedReferralsMinor, 25);

      assert.equal((await ledger.getWalletSummary(saUserId)).pendingMinor, 0);
      assert.equal((await ledger.getWalletSummary(sponsorId)).pendingMinor, 0);

      // Post-approval Chargeback clawback on Conversion #1 (Available 250 -> 0)
      const cb1 = await apiJson<{ reversedMinor: number }>(`/admin/cpa/conversions/${conv1Id}/chargeback`, {
        method: 'POST',
        token: adminToken,
        body: { reason: 'Late advertiser clawback' },
      });
      assert.equal(cb1.status, 201);
      assert.equal(cb1.json.data?.reversedMinor, 250);

      const finalUserWallet = await ledger.getWalletSummary(saUserId);
      assert.equal(finalUserWallet.availableMinor, 0);
      assert.equal(finalUserWallet.reversedMinor, 500);

      const flags = await db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM fraud_flags WHERE user_id = $1 AND rule_code = 'CPA_CHARGEBACK_SIGNAL'`,
        [saUserId]
      );
      assert.equal(Number(flags.rows[0].cnt), 2, 'Both chargebacks must create CPA_CHARGEBACK_SIGNAL fraud flags');
    });

    await t.test('4. Advertising Ad-to-Cash Separation Enforcement & Sanitized Pixels/SEO Public Config', async () => {
      // Coupling AdMob to cashable rewards MUST be blocked
      const badAd = await apiJson('/admin/ads/placements', {
        method: 'POST',
        token: adminToken,
        body: {
          name: 'Illegal Cash AdMob',
          provider: 'admob',
          slot: 'mobile_banner',
          platform: 'android',
          unitOrZoneId: 'ca-app-pub-test',
          cashRewardCoupled: true,
          policyVerified: true,
          isEnabled: true,
        },
      });
      assert.equal(badAd.status, 400);
      assert.equal(badAd.json.error?.code, 'AD_REWARD_COUPLING_PROHIBITED');

      // Compliant Display Placement succeeds
      const goodAd = await apiJson<{ id: string; cashRewardCoupled: boolean }>('/admin/ads/placements', {
        method: 'POST',
        token: adminToken,
        body: {
          name: `Display Banner ${runSuffix}`,
          provider: 'adsterra',
          slot: 'footer_native',
          platform: 'web',
          unitOrZoneId: `zone_${runSuffix}`,
          allowedCountries: ['TN', 'SA'],
          cashRewardCoupled: false,
          policyVerified: true,
          isEnabled: true,
        },
      });
      assert.equal(goodAd.status, 201);
      assert.equal(goodAd.json.data?.cashRewardCoupled, false);

      // Update Tracking Pixels with secret Meta CAPI token + SEO
      const secretCapiToken = `EAAG_SECRET_CAPI_${runSuffix}`;
      const pxSave = await apiJson<{ hasMetaCapiSecret: boolean }>('/admin/marketing/pixels', {
        method: 'PUT',
        token: adminToken,
        body: {
          metaPixelId: '987654321098765',
          metaEnabled: true,
          metaCapiAccessToken: secretCapiToken,
          tiktokPixelId: 'TTPIXEL2026',
          tiktokEnabled: true,
          ga4MeasurementId: 'G-QF2026TEST',
          ga4Enabled: true,
        },
      });
      assert.equal(pxSave.status, 200);
      assert.equal(pxSave.json.data?.hasMetaCapiSecret, true);

      // Public config MUST expose ONLY public IDs and NEVER leak CAPI secret!
      const pub = await apiJson<{
        pixels: { metaPixelId: string; tiktokPixelId: string; ga4MeasurementId: string };
        adPlacements: Array<{ id: string; cashRewardCoupled: boolean }>;
      }>('/marketing/public-config?country=TN');
      assert.equal(pub.status, 200);
      assert.equal(pub.json.data?.pixels.metaPixelId, '987654321098765');
      assert.equal(pub.json.data?.pixels.tiktokPixelId, 'TTPIXEL2026');
      assert.equal(pub.json.data?.pixels.ga4MeasurementId, 'G-QF2026TEST');
      assert.ok(!JSON.stringify(pub.json).includes(secretCapiToken), 'Meta CAPI server secret MUST NEVER leak in public config');
      assert.ok(pub.json.data!.adPlacements.some((a) => a.id === goodAd.json.data!.id && a.cashRewardCoupled === false));

      // Final System-Wide Double-Entry Reconciliation Check
      const recon = await ledger.reconcileSystem();
      assert.equal(recon.balanced, true, 'Ledger must remain 100% balanced after all Phase 3 CPA & Chargeback operations');
      assert.equal(recon.totalDebitsMinor, recon.totalCreditsMinor);
      assert.equal(recon.walletMismatches, 0);
    });
  } finally {
    await app.close();
  }
});
