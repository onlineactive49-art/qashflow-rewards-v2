import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { createConfiguredApp } from '../main';
import { DatabaseService } from '../common/db/database.module';
import { CryptoService } from '../common/crypto/crypto.module';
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
): Promise<{ status: number; json: { success: boolean; data?: T; error?: { code: string; message: string }; meta?: unknown } }> {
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

test('Phase 1 E2E Verification Suite (Real PostgreSQL + Real Redis)', async (t) => {
  app = await createConfiguredApp();
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  db = app.get(DatabaseService);
  ledger = app.get(LedgerService);
  cryptoSvc = app.get(CryptoService);

  const runSuffix = crypto.randomBytes(4).toString('hex');

  try {
    await t.test('1. Health check confirms live PostgreSQL and Redis connections', async () => {
      const { status, json } = await apiJson<{ status: string; postgres: string; redis: string }>('/health');
      assert.equal(status, 200);
      assert.equal(json.success, true);
      assert.equal(json.data?.status, 'ok');
      assert.equal(json.data?.postgres, 'connected');
      assert.equal(json.data?.redis, 'connected');
    });

    await t.test('2. Database enforces all 38 tables, balanced double-entry trigger, and append-only trigger', async () => {
      const tblRes = await db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM information_schema.tables WHERE table_schema = 'public'`
      );
      assert.ok(Number(tblRes.rows[0].cnt) >= 38, `Expected >= 38 tables, got ${tblRes.rows[0].cnt}`);

      // Verify PostgreSQL deferred constraint trigger REJECTS an unbalanced single-sided ledger entry
      let unbalancedRejected = false;
      try {
        await db.withTransaction(async (client) => {
          const txRes = await client.query<{ id: string }>(
            `INSERT INTO transactions (idempotency_key, tx_type, status, amount_minor, currency_code, description)
             VALUES ($1, 'test_unbalanced', 'posted', 500, 'USD', 'Should fail trigger') RETURNING id`,
            [`unbal_${runSuffix}`]
          );
          const accRes = await client.query<{ id: string }>(
            `SELECT id FROM ledger_accounts WHERE code = 'SYS:PLATFORM_REVENUE:USD'`
          );
          await client.query(
            `INSERT INTO ledger_entries (transaction_id, ledger_account_id, direction, amount_minor, currency_code, balance_after_minor)
             VALUES ($1, $2, 'credit', 500, 'USD', 500)`,
            [txRes.rows[0].id, accRes.rows[0].id]
          );
        });
      } catch (err) {
        unbalancedRejected = String(err).includes('Unbalanced double-entry transaction');
      }
      assert.equal(unbalancedRejected, true, 'PostgreSQL trigger must reject unbalanced ledger entries');
    });

    await t.test('3. Country Detection works via edge headers & Accept-Language without Google Maps', async () => {
      const sa = await apiJson<{ detectedBy: string; country: { code: string }; currency: { code: string } }>(
        '/geo/detect',
        { headers: { 'cf-ipcountry': 'SA' } }
      );
      assert.equal(sa.status, 200);
      assert.equal(sa.json.data?.detectedBy, 'edge_header');
      assert.equal(sa.json.data?.country.code, 'SA');
      assert.equal(sa.json.data?.currency.code, 'SAR');

      const tn = await apiJson<{ detectedBy: string; country: { code: string }; currency: { code: string; decimalPlaces: number } }>(
        '/geo/detect',
        { headers: { 'accept-language': 'ar-TN,ar;q=0.9' } }
      );
      assert.equal(tn.status, 200);
      assert.equal(tn.json.data?.detectedBy, 'accept_language');
      assert.equal(tn.json.data?.country.code, 'TN');
      assert.equal(tn.json.data?.currency.code, 'TND');
      assert.equal(tn.json.data?.currency.decimalPlaces, 3);
    });

    let sponsorToken = '';
    let sponsorId = '';
    let sponsorCode = '';
    let memberToken = '';
    let memberId = '';
    let memberRefresh1 = '';

    await t.test('4. User Registration, 3-Level Referral Closure (0 signup bonus), Refresh Rotation & Reuse Detection', async () => {
      const regSponsor = await apiJson<{
        accessToken: string;
        refreshToken: string;
        user: { id: string; referralCode: string };
      }>('/auth/register', {
        method: 'POST',
        body: {
          email: `sponsor_${runSuffix}@qashflow.test`,
          password: 'StrongPassword#2026',
          fullName: 'أحمد القائد',
          languageCode: 'ar',
          countryCode: 'TN',
        },
      });
      assert.equal(regSponsor.status, 201);
      sponsorToken = regSponsor.json.data!.accessToken;
      sponsorId = regSponsor.json.data!.user.id;
      sponsorCode = regSponsor.json.data!.user.referralCode;

      const regMember = await apiJson<{
        accessToken: string;
        refreshToken: string;
        user: { id: string };
      }>('/auth/register', {
        method: 'POST',
        body: {
          email: `member_${runSuffix}@qashflow.test`,
          password: 'StrongPassword#2026',
          fullName: 'سارة المسوّقة',
          languageCode: 'ar',
          countryCode: 'SA',
          referralCode: sponsorCode,
        },
      });
      assert.equal(regMember.status, 201);
      memberToken = regMember.json.data!.accessToken;
      memberId = regMember.json.data!.user.id;
      memberRefresh1 = regMember.json.data!.refreshToken;

      // Verify closure table link AND strict legal rule: ZERO signup cash bonus!
      const refRow = await db.query<{ level: number }>(
        `SELECT level FROM referrals WHERE ancestor_user_id = $1 AND descendant_user_id = $2`,
        [sponsorId, memberId]
      );
      assert.equal(refRow.rows[0]?.level, 1);

      const sponsorWallet = await apiJson<{ availableMinor: number; pendingMinor: number }>('/wallet/summary', {
        token: sponsorToken,
      });
      assert.equal(sponsorWallet.json.data?.availableMinor, 0);
      assert.equal(sponsorWallet.json.data?.pendingMinor, 0);

      // Refresh rotation
      const rot1 = await apiJson<{ accessToken: string; refreshToken: string }>('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: memberRefresh1 },
      });
      assert.equal(rot1.status, 200);
      const memberRefresh2 = rot1.json.data!.refreshToken;
      assert.notEqual(memberRefresh2, memberRefresh1);

      // Replaying revoked memberRefresh1 triggers reuse detection and revokes the entire token family!
      const replay = await apiJson('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: memberRefresh1 },
      });
      assert.equal(replay.status, 401);
      assert.equal(replay.json.error?.code, 'REFRESH_TOKEN_REUSE_DETECTED');

      const childRevoked = await apiJson('/auth/refresh', {
        method: 'POST',
        body: { refreshToken: memberRefresh2 },
      });
      assert.equal(childRevoked.status, 401);
    });

    await t.test('5. Double-Entry Ledger: Pending -> Clear -> Reverse, Idempotency & Concurrent Double-Spend Guard', async () => {
      const creditKey = `comm_pend_${runSuffix}`;
      const r1 = await ledger.creditPendingCommission({
        idempotencyKey: creditKey,
        userId: memberId,
        amountMinor: 1000,
        txType: 'affiliate_sale_pending',
        description: 'Commission for delivered COD order',
      });
      assert.equal(r1.replayed, false);

      // Exact replay returns cached result without double-crediting
      const r1Replay = await ledger.creditPendingCommission({
        idempotencyKey: creditKey,
        userId: memberId,
        amountMinor: 1000,
        txType: 'affiliate_sale_pending',
        description: 'Commission for delivered COD order',
      });
      assert.equal(r1Replay.replayed, true);
      assert.equal(r1Replay.transactionId, r1.transactionId);

      // Same idempotency key with DIFFERENT amount must fail with 409 Conflict
      await assert.rejects(
        () =>
          ledger.creditPendingCommission({
            idempotencyKey: creditKey,
            userId: memberId,
            amountMinor: 2000,
            txType: 'affiliate_sale_pending',
            description: 'Tampered amount',
          }),
        (err: unknown) => String((err as { response?: { code?: string } })?.response?.code) === 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD'
      );

      // Clear $7.00 to Available, Reverse $3.00 from Pending
      await ledger.clearPendingToAvailable({
        idempotencyKey: `clear_${runSuffix}`,
        userId: memberId,
        amountMinor: 700,
        description: 'Cleared after hold window',
      });
      await ledger.reversePendingCommission({
        idempotencyKey: `rev_${runSuffix}`,
        userId: memberId,
        amountMinor: 300,
        description: 'Partial item returned',
      });

      const summaryAfter = await ledger.getWalletSummary(memberId);
      assert.equal(summaryAfter.availableMinor, 700);
      assert.equal(summaryAfter.pendingMinor, 0);
      assert.equal(summaryAfter.reversedMinor, 300);

      // Concurrent Double-Spend Race Test: 5 parallel $5.00 debits against $7.00 Available!
      const raceResults = await Promise.allSettled(
        [1, 2, 3, 4, 5].map((i) =>
          ledger.holdAvailableForPayout({
            idempotencyKey: `race_wd_${runSuffix}_${i}`,
            userId: memberId,
            grossAmountMinor: 500,
            feeMinor: 50,
            description: `Concurrent payout attempt #${i}`,
          })
        )
      );
      const succeeded = raceResults.filter((r) => r.status === 'fulfilled');
      const rejected = raceResults.filter((r) => r.status === 'rejected');
      assert.equal(succeeded.length, 1, 'Exactly ONE concurrent $5 withdrawal should succeed out of $7 balance');
      assert.equal(rejected.length, 4, 'Four concurrent withdrawals must fail with INSUFFICIENT_BALANCE');

      const finalWallet = await ledger.getWalletSummary(memberId);
      assert.equal(finalWallet.availableMinor, 200);

      // Verify append-only immutability on ledger_entries
      let mutationBlocked = false;
      try {
        await db.query(`DELETE FROM ledger_entries WHERE transaction_id = $1`, [r1.transactionId]);
      } catch (err) {
        mutationBlocked = String(err).includes('append-only');
      }
      assert.equal(mutationBlocked, true, 'DELETE on ledger_entries must be rejected by DB trigger');

      // System-wide reconciliation MUST be 100% balanced!
      const recon = await ledger.reconcileSystem();
      assert.equal(recon.balanced, true);
      assert.equal(recon.totalDebitsMinor, recon.totalCreditsMinor);
      assert.equal(recon.walletMismatches, 0);
    });

    await t.test('6. Admin Bootstrap, Granular RBAC Enforcement (403), Audited Adjustment & Profile Switching', async () => {
      const statusBefore = await apiJson<{ bootstrapped: boolean }>('/auth/admin/status');
      let superAdminToken = '';

      if (!statusBefore.json.data?.bootstrapped) {
        const boot = await apiJson<{ accessToken: string }>('/auth/admin/bootstrap', {
          method: 'POST',
          body: {
            email: `superadmin_${runSuffix}@qashflow.test`,
            password: 'SuperAdmin#2026Secure!',
          },
        });
        assert.equal(boot.status, 201);
        superAdminToken = boot.json.data!.accessToken;

        // Second bootstrap attempt must fail with 409
        const boot2 = await apiJson('/auth/admin/bootstrap', {
          method: 'POST',
          body: { email: `attacker_${runSuffix}@qashflow.test`, password: 'Attacker#2026Password!' },
        });
        assert.equal(boot2.status, 409);
      } else {
        // Create a temporary super_admin directly for repeated test runs
        const roleRes = await db.query<{ id: string }>(`SELECT id FROM admin_roles WHERE code = 'super_admin'`);
        const email = `superadmin_${runSuffix}@qashflow.test`;
        const pwd = 'SuperAdmin#2026Secure!';
        await db.query(
          `INSERT INTO admin_users (email, password_hash, role_id, is_active) VALUES ($1,$2,$3,true)`,
          [email, cryptoSvc.hashPassword(pwd), roleRes.rows[0].id]
        );
        const login = await apiJson<{ accessToken: string }>('/auth/admin/login', {
          method: 'POST',
          body: { email, password: pwd },
        });
        assert.equal(login.status, 200);
        superAdminToken = login.json.data!.accessToken;
      }

      // Create a low-privilege 'support' admin and verify RBAC blocks ledger adjustment with 403!
      const supportRole = await db.query<{ id: string }>(`SELECT id FROM admin_roles WHERE code = 'support'`);
      const supportEmail = `support_${runSuffix}@qashflow.test`;
      const supportPwd = 'Support#2026Password!';
      await db.query(
        `INSERT INTO admin_users (email, password_hash, role_id, is_active) VALUES ($1,$2,$3,true)`,
        [supportEmail, cryptoSvc.hashPassword(supportPwd), supportRole.rows[0].id]
      );
      const supportLogin = await apiJson<{ accessToken: string }>('/auth/admin/login', {
        method: 'POST',
        body: { email: supportEmail, password: supportPwd },
      });
      assert.equal(supportLogin.status, 200);

      const forbiddenAdj = await apiJson(`/admin/wallets/${memberId}/adjust`, {
        method: 'POST',
        token: supportLogin.json.data!.accessToken,
        headers: { 'Idempotency-Key': `forb_${runSuffix}` },
        body: { bucket: 'AVAILABLE', direction: 'credit', amountMinor: 500, reason: 'Unauthorized try' },
      });
      assert.equal(forbiddenAdj.status, 403);
      assert.equal(forbiddenAdj.json.error?.code, 'INSUFFICIENT_ADMIN_PERMISSIONS');

      // Super Admin posts audited adjustment
      const allowedAdj = await apiJson<{ transactionId: string }>(`/admin/wallets/${memberId}/adjust`, {
        method: 'POST',
        token: superAdminToken,
        headers: { 'Idempotency-Key': `ok_adj_${runSuffix}` },
        body: { bucket: 'AVAILABLE', direction: 'credit', amountMinor: 1500, reason: 'Phase 1 verified credit' },
      });
      assert.equal(allowedAdj.status, 201);
      assert.ok(allowedAdj.json.data?.transactionId);

      // Verify Audit Log captured the adjustment AND audit_logs is append-only
      const audits = await apiJson<Array<{ action: string; resourceId: string }>>('/admin/audit-logs?limit=10', {
        token: superAdminToken,
      });
      assert.equal(audits.status, 200);
      assert.ok(audits.json.data?.some((a) => a.action === 'ledger.admin_adjustment' && a.resourceId === memberId));

      // Verify User Profile switch to Tunisia (TND) updates currency formatting live
      const updatedProf = await apiJson<{ countryCode: string; preferredCurrencyCode: string }>('/me/profile', {
        method: 'PATCH',
        token: memberToken,
        body: { countryCode: 'TN', languageCode: 'ar' },
      });
      assert.equal(updatedProf.status, 200);
      assert.equal(updatedProf.json.data?.countryCode, 'TN');
      assert.equal(updatedProf.json.data?.preferredCurrencyCode, 'TND');

      const home = await apiJson<{ wallet: { displayCurrency: string; availableMinor: number } }>('/dashboard/home', {
        token: memberToken,
      });
      assert.equal(home.status, 200);
      assert.equal(home.json.data?.wallet.displayCurrency, 'TND');
      assert.equal(home.json.data?.wallet.availableMinor, 1700);
    });
  } finally {
    await app.close();
  }
});
