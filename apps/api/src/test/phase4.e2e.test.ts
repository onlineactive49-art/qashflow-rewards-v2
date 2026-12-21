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

test('Phase 4 E2E Verification Suite (3-Level Referral Analytics, Multi-Signal Anti-Fraud & In-App Notifications)', async (t) => {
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
  const adminEmail = `p4admin_${runSuffix}@qashflow.test`;
  const adminPwd = 'Phase4Admin#2026!';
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

  let rootId = '';
  let rootToken = '';
  let cToken = '';
  let cId = '';

  try {
    await t.test('1. 3-Level Referral Closure Cap (L1/L2/L3 Only), Real-Sale Attribution & Anti-Pyramid Settings Guard', async () => {
      // Build 5-node chain: Root -> A (L1) -> B (L2) -> C (L3) -> D (L4 — must NOT appear under Root)
      const reg = async (tag: string, refCode?: string, ipLast = '11') => {
        const res = await apiJson<{ accessToken: string; user: { id: string; referralCode: string } }>('/auth/register', {
          method: 'POST',
          headers: {
            'x-forwarded-for': `198.51.100.${ipLast}`,
            'x-device-signal': `dev_${tag}_${runSuffix}`,
          },
          body: {
            email: `p4_${tag}_${runSuffix}@qashflow.test`,
            password: 'UserPass#2026',
            fullName: `عضو ${tag}`,
            languageCode: 'ar',
            countryCode: 'TN',
            ...(refCode ? { referralCode: refCode } : {}),
          },
        });
        assert.equal(res.status, 201);
        return res.json.data!;
      };

      const root = await reg('root', undefined, '11');
      rootId = root.user.id;
      rootToken = root.accessToken;
      const a = await reg('a', root.user.referralCode, '12');
      const b = await reg('b', a.user.referralCode, '13');
      const c = await reg('c', b.user.referralCode, '14');
      cToken = c.accessToken;
      cId = c.user.id;
      await reg('d', c.user.referralCode, '15');

      // Check Root's 3-level tree: exactly 1 in L1, 1 in L2, 1 in L3, totalCount = 3 (D excluded!)
      const tree = await apiJson<{
        level1: unknown[];
        level2: unknown[];
        level3: unknown[];
        totalCount: number;
      }>('/referrals/tree', { token: rootToken });
      assert.equal(tree.status, 200);
      assert.equal(tree.json.data?.level1.length, 1);
      assert.equal(tree.json.data?.level2.length, 1);
      assert.equal(tree.json.data?.level3.length, 1);
      assert.equal(tree.json.data?.totalCount, 3);

      // C sells a seeded physical product -> Delivered -> Root receives L3 (2%) commission!
      const prods = await apiJson<Array<{ id: string }>>('/catalog/physical?country=TN');
      assert.ok(prods.json.data && prods.json.data.length > 0);
      const productId = prods.json.data![0].id;

      const link = await apiJson<{ code: string }>('/affiliate/links', {
        method: 'POST',
        token: cToken,
        body: { targetType: 'product', productId },
      });
      const ord = await apiJson<{ id: string }>('/orders/physical', {
        method: 'POST',
        headers: { 'Idempotency-Key': `p4_l3_ord_${runSuffix}` },
        body: {
          productId,
          quantity: 1,
          countryCode: 'TN',
          customerName: 'زبون حقيقي',
          customerPhone: `+21629${runSuffix.slice(0, 6).replace(/[a-f]/g, '7')}`,
          customerCity: 'سوسة',
          customerAddress: 'شارع الاستقلال 8',
          affiliateLinkCode: link.json.data!.code,
        },
      });
      assert.equal(ord.status, 201);

      await apiJson(`/admin/orders/${ord.json.data!.id}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { status: 'delivered' },
      });

      const rootSummary = await apiJson<{
        levels: Array<{ level: number; pendingMinor: number }>;
      }>('/referrals/summary', { token: rootToken });
      assert.equal(rootSummary.status, 200);
      const l3Entry = rootSummary.json.data!.levels.find((x) => x.level === 3)!;
      assert.ok(l3Entry.pendingMinor > 0, 'Root must receive L3 sales commission from C verified COD sale');

      const rootComms = await apiJson<Array<{ level: number; amountMinor: number }>>('/referrals/commissions?level=3', {
        token: rootToken,
      });
      assert.equal(rootComms.status, 200);
      assert.equal(rootComms.json.data!.length, 1);

      // Anti-Pyramid Settings Guard tests
      const badSignup = await apiJson('/admin/referrals/settings', {
        method: 'PUT',
        token: adminToken,
        body: { signupBonusMinor: 200 },
      });
      assert.equal(badSignup.status, 400);
      assert.equal(badSignup.json.error?.code, 'RECRUITMENT_BONUS_PROHIBITED');

      const badDeposit = await apiJson('/admin/referrals/settings', {
        method: 'PUT',
        token: adminToken,
        body: { depositCommissionPct: 5 },
      });
      assert.equal(badDeposit.status, 400);
      assert.equal(badDeposit.json.error?.code, 'DEPOSIT_COMMISSION_PROHIBITED');

      const badCap = await apiJson('/admin/referrals/settings', {
        method: 'PUT',
        token: adminToken,
        body: { level1Pct: 30, level2Pct: 20, level3Pct: 10, maxMarginAllocationPct: 50 },
      });
      assert.equal(badCap.status, 400);
      assert.equal(badCap.json.error?.code, 'REFERRAL_RATES_EXCEED_MARGIN_CAP');
    });

    await t.test('2. Multi-Signal Anti-Fraud (NO IP-Only False Positive, Same-Device Ring Caught, Risk Resolution & Risk Score Restore)', async () => {
      const sharedIp = `203.0.113.${(parseInt(runSuffix.slice(0, 2), 16) % 200) + 10}`;

      // Innocent User 1 and Innocent User 2 share the SAME carrier NAT IP, but DIFFERENT devices -> ZERO flags!
      const u1 = await apiJson<{ user: { id: string; referralCode: string } }>('/auth/register', {
        method: 'POST',
        headers: { 'x-forwarded-for': sharedIp, 'x-device-signal': `clean_device_1_${runSuffix}` },
        body: {
          email: `innocent1_${runSuffix}@qashflow.test`,
          password: 'UserPass#2026',
          fullName: 'مستخدم بريء 1',
          languageCode: 'ar',
          countryCode: 'TN',
        },
      });
      assert.equal(u1.status, 201);

      const u2 = await apiJson<{ user: { id: string } }>('/auth/register', {
        method: 'POST',
        headers: { 'x-forwarded-for': sharedIp, 'x-device-signal': `clean_device_2_${runSuffix}` },
        body: {
          email: `innocent2_${runSuffix}@qashflow.test`,
          password: 'UserPass#2026',
          fullName: 'مستخدم بريء 2',
          languageCode: 'ar',
          countryCode: 'TN',
        },
      });
      assert.equal(u2.status, 201);

      const u2Flags = await db.query<{ cnt: string }>(`SELECT COUNT(*) AS cnt FROM fraud_flags WHERE user_id = $1`, [
        u2.json.data!.user.id,
      ]);
      assert.equal(Number(u2Flags.rows[0].cnt), 0, 'IP overlap alone MUST NOT trigger a fraud flag');

      // Abusive User 3 registers with SAME IP + SAME Device as User 1 AND uses User 1 referral code!
      const u3 = await apiJson<{ user: { id: string } }>('/auth/register', {
        method: 'POST',
        headers: { 'x-forwarded-for': sharedIp, 'x-device-signal': `clean_device_1_${runSuffix}` },
        body: {
          email: `ring_abuse_${runSuffix}@qashflow.test`,
          password: 'UserPass#2026',
          fullName: 'حساب مكرر',
          languageCode: 'ar',
          countryCode: 'TN',
          referralCode: u1.json.data!.user.referralCode,
        },
      });
      assert.equal(u3.status, 201);
      const u3Id = u3.json.data!.user.id;

      const u3Flags = await db.query<{ id: string; rule_code: string }>(
        `SELECT id, rule_code FROM fraud_flags WHERE user_id = $1 ORDER BY created_at ASC`,
        [u3Id]
      );
      const codes = u3Flags.rows.map((r) => r.rule_code);
      assert.ok(codes.includes('MULTI_ACCOUNT_DEVICE_AND_IP'), 'Combined Device + IP must trigger MULTI_ACCOUNT_DEVICE_AND_IP');
      assert.ok(codes.includes('REFERRAL_RING_SAME_DEVICE'), 'Same-device referral must trigger REFERRAL_RING_SAME_DEVICE');

      // Withdrawal Risk Assessment must block or require review for u3
      const riskEval = await apiJson<{ decision: string; riskScore: number }>(
        `/admin/fraud/assess-user/${u3Id}?amountMinor=2000`,
        { token: adminToken }
      );
      assert.equal(riskEval.status, 200);
      assert.ok(riskEval.json.data!.decision !== 'auto_eligible');
      const scoreBeforeFalsePos = riskEval.json.data!.riskScore;

      // Resolve first flag as false_positive -> risk_score decreases cleanly!
      const fpRes = await apiJson(`/admin/fraud/flags/${u3Flags.rows[0].id}/resolve`, {
        method: 'PATCH',
        token: adminToken,
        body: { resolutionStatus: 'false_positive', note: 'Testing score restoration' },
      });
      assert.equal(fpRes.status, 200);

      const scoreAfterFp = await db.query<{ risk_score: number }>(`SELECT risk_score FROM users WHERE id = $1`, [u3Id]);
      assert.ok(Number(scoreAfterFp.rows[0].risk_score) < scoreBeforeFalsePos, 'False positive must restore risk score');

      // Resolve second flag as confirmed_fraud + suspend -> account suspended & refresh tokens revoked
      const confRes = await apiJson(`/admin/fraud/flags/${u3Flags.rows[1].id}/resolve`, {
        method: 'PATCH',
        token: adminToken,
        body: { resolutionStatus: 'confirmed_fraud', actionOnUser: 'suspend', note: 'Confirmed referral ring' },
      });
      assert.equal(confRes.status, 200);
      const u3After = await db.query<{ status: string }>(`SELECT status FROM users WHERE id = $1`, [u3Id]);
      assert.equal(u3After.rows[0].status, 'suspended');
    });

    await t.test('3. Fake COD Order Phone Velocity & High COD Return Rate Fraud Detection', async () => {
      const prods = await apiJson<Array<{ id: string }>>('/catalog/physical?country=TN');
      const productId = prods.json.data![0].id;
      const spamPhone = `+21671${runSuffix.slice(0, 6).replace(/[a-f]/g, '9')}`;

      let orderIds: string[] = [];
      for (let i = 1; i <= 3; i++) {
        const o = await apiJson<{ id: string }>('/orders/physical', {
          method: 'POST',
          token: cToken,
          headers: { 'Idempotency-Key': `p4_spam_${runSuffix}_${i}` },
          body: {
            productId,
            quantity: 1,
            countryCode: 'TN',
            customerName: `عميل متكرر ${i}`,
            customerPhone: spamPhone,
            customerCity: 'تونس',
            customerAddress: 'العنوان التجريبي 99',
            asMarketerForCustomer: true,
          },
        });
        assert.equal(o.status, 201);
        orderIds.push(o.json.data!.id);
      }

      const velFlag = await db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM fraud_flags WHERE entity_id = $1 AND rule_code = 'FAKE_COD_ORDER_VELOCITY'`,
        [orderIds[2]]
      );
      assert.equal(Number(velFlag.rows[0].cnt), 1, '3rd rapid pending COD order on same phone must flag FAKE_COD_ORDER_VELOCITY');

      // Return all 3 orders (C now has 1 delivered + 3 returned = 75% return rate >= 4 orders -> HIGH_COD_RETURN_RATE!)
      for (const oid of orderIds) {
        await apiJson(`/admin/orders/${oid}/status`, {
          method: 'PATCH',
          token: adminToken,
          body: { status: 'returned', reason: 'Unreachable fake customer' },
        });
      }

      const retFlag = await db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM fraud_flags WHERE user_id = $1 AND rule_code = 'HIGH_COD_RETURN_RATE'`,
        [cId]
      );
      assert.equal(Number(retFlag.rows[0].cnt), 1, 'Marketer with 75% COD return rate (>=4 orders) must trigger HIGH_COD_RETURN_RATE');
    });

    await t.test('4. In-App Notifications Dispatch, Unread Counter, Mark-All-Read & Final Ledger Reconciliation', async () => {
      const sent = await apiJson<{ recipientsCount: number }>('/admin/notifications/send', {
        method: 'POST',
        token: adminToken,
        body: {
          userId: rootId,
          channel: 'in_app',
          category: 'announcement',
          title: 'مرحباً بك في المرحلة الرابعة',
          body: 'تم تفعيل شجرة الإحالات ومراقبة المخاطر لحسابك.',
        },
      });
      assert.equal(sent.status, 201);
      assert.equal(sent.json.data?.recipientsCount, 1);

      const listBefore = await apiJson<{ unreadCount: number; items: Array<{ id: string }> }>('/notifications', {
        token: rootToken,
      });
      assert.equal(listBefore.status, 200);
      assert.equal(listBefore.json.data?.unreadCount, 1);

      const readAll = await apiJson<{ markedRead: number }>('/notifications/read-all', {
        method: 'POST',
        token: rootToken,
      });
      assert.equal(readAll.status, 201);
      assert.equal(readAll.json.data?.markedRead, 1);

      const listAfter = await apiJson<{ unreadCount: number }>('/notifications', { token: rootToken });
      assert.equal(listAfter.json.data?.unreadCount, 0);

      // Final System-Wide Double-Entry Reconciliation
      const recon = await ledger.reconcileSystem();
      assert.equal(recon.balanced, true);
      assert.equal(recon.totalDebitsMinor, recon.totalCreditsMinor);
      assert.equal(recon.walletMismatches, 0);
    });
  } finally {
    await app.close();
  }
});
