import * as assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { assertCriticalSecrets } from '../common/config/env';
import { DatabaseService } from '../common/db/database.module';
import { createConfiguredApp } from '../main';

let app: INestApplication;
let baseUrl: string;
let db: DatabaseService;

async function req(path: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, json };
}

describe('Phase 7 — Production Security, Ledger Integrity & Performance Audit', () => {
  before(async () => {
    app = await createConfiguredApp();
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;
    db = app.get(DatabaseService);
  });

  after(async () => {
    if (app) await app.close();
  });

  it('1. Deep /health and /health/ready probes verify Postgres, Redis, and Double-Entry Trial Balance = 0', async () => {
    const health = await req('/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data.status, 'ok');
    assert.equal(health.json.data.phase, 7);
    assert.equal(health.json.data.version, '2.0.0');

    const ready = await req('/health/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.json.data.status, 'ready');
    assert.equal(ready.json.data.checks.postgres, 'ok');
    assert.equal(ready.json.data.checks.redis, 'ok');
    assert.equal(ready.json.data.checks.ledgerTrialBalance.balanced, true);
    assert.equal(ready.json.data.checks.ledgerTrialBalance.deltaMinor, 0);
  });

  it('2. Enforces strict HTTP security headers and strips X-Powered-By fingerprint', async () => {
    const res = await req('/geo/detect');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('strict-transport-security')?.includes('max-age=63072000'));
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.ok(res.headers.get('x-request-id')?.startsWith('req_'));
    assert.ok(res.headers.get('x-ratelimit-limit'));
  });

  it('3. assertCriticalSecrets blocks weak defaults, identical JWT keys, bad hex keys, and localhost CORS in production', () => {
    const validKeyHex = 'a'.repeat(64);
    assert.throws(
      () =>
        assertCriticalSecrets({
          JWT_ACCESS_SECRET: 'same_secret_value_at_least_32_characters_long',
          JWT_REFRESH_SECRET: 'same_secret_value_at_least_32_characters_long',
          SECRETS_ENCRYPTION_KEY: validKeyHex,
        }),
      /must be distinct/
    );

    assert.throws(
      () =>
        assertCriticalSecrets({
          JWT_ACCESS_SECRET: 'access_secret_value_at_least_32_characters_long',
          JWT_REFRESH_SECRET: 'refresh_secret_value_at_least_32_characters_long',
          SECRETS_ENCRYPTION_KEY: 'z'.repeat(64),
        }),
      /valid 64-char hex/
    );

    assert.throws(
      () =>
        assertCriticalSecrets({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'access_secret_value_at_least_32_characters_long',
          JWT_REFRESH_SECRET: 'refresh_secret_value_at_least_32_characters_long',
          SECRETS_ENCRYPTION_KEY: validKeyHex,
          DATABASE_URL: 'postgresql://qashflow:qashflow_dev_password@pg:5432/prod',
          WEB_ORIGIN: 'https://app.qashflow.app',
        }),
      /default development password/
    );

    assert.throws(
      () =>
        assertCriticalSecrets({
          NODE_ENV: 'production',
          JWT_ACCESS_SECRET: 'access_secret_value_at_least_32_characters_long',
          JWT_REFRESH_SECRET: 'refresh_secret_value_at_least_32_characters_long',
          SECRETS_ENCRYPTION_KEY: validKeyHex,
          DATABASE_URL: 'postgresql://qashflow:StrongProdPass99!@pg:5432/prod',
          WEB_ORIGIN: 'http://localhost:3000',
        }),
      /HTTPS production origin/
    );
  });

  it('4. Redis sliding-window rate limiter blocks brute-force auth bursts with HTTP 429 & Retry-After', async () => {
    const prevAuthMax = process.env.RATE_LIMIT_AUTH_MAX;
    process.env.RATE_LIMIT_AUTH_MAX = '4';
    const syntheticIp = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;
    try {
      const statuses: number[] = [];
      let blockedHeaders: Headers | null = null;
      let blockedBody: any = null;

      for (let i = 0; i < 6; i++) {
        const r = await req('/auth/login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': syntheticIp },
          body: JSON.stringify({ email: 'nobody@audit.local', password: 'WrongPassword123' }),
        });
        statuses.push(r.status);
        if (r.status === 429) {
          blockedHeaders = r.headers;
          blockedBody = r.json;
        }
      }

      assert.equal(statuses.slice(0, 4).every((s) => s === 401), true);
      assert.equal(statuses[4], 429);
      assert.equal(statuses[5], 429);
      assert.equal(blockedBody?.error?.code, 'RATE_LIMITED');
      assert.ok(Number(blockedHeaders?.get('retry-after')) > 0);
    } finally {
      if (prevAuthMax === undefined) {
        delete process.env.RATE_LIMIT_AUTH_MAX;
      } else {
        process.env.RATE_LIMIT_AUTH_MAX = prevAuthMax;
      }
    }
  });

  it('5. Rejects oversized JSON payloads (>1MB -> 413) and mass-assignment privilege fields (-> 400)', async () => {
    const hugeBody = JSON.stringify({ fullName: 'A'.repeat(1_200_000) });
    const oversized = await req('/auth/register', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '203.0.113.77' },
      body: hugeBody,
    });
    assert.equal(oversized.status, 413);

    const massAssign = await req('/auth/register', {
      method: 'POST',
      headers: { 'X-Forwarded-For': '203.0.113.78' },
      body: JSON.stringify({
        fullName: 'Audit Tester',
        email: `mass_${Date.now()}@audit.local`,
        password: 'Password123!',
        countryCode: 'TN',
        isSuperAdmin: true,
        availableMinor: 99999999,
      }),
    });
    assert.equal(massAssign.status, 400);
  });

  it('6. Verifies Phase 7 performance indexes in PostgreSQL and zero Wallet-to-Ledger accounting drift', async () => {
    const idxRes = await db.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname IN (
           'idx_orders_affiliate_type_status',
           'idx_orders_buyer_created',
           'idx_affiliate_comm_user_status',
           'idx_referral_comm_source_event',
           'idx_users_risk_score_high'
         )`
    );
    assert.equal(idxRes.rowCount, 5);

    const driftRes = await db.query(
      `SELECT w.user_id
       FROM wallets w
       LEFT JOIN ledger_accounts la_av
         ON la_av.owner_type = 'user' AND la_av.owner_id = w.user_id AND la_av.bucket = 'available' AND la_av.currency_code = w.currency_code
       LEFT JOIN ledger_accounts la_pe
         ON la_pe.owner_type = 'user' AND la_pe.owner_id = w.user_id AND la_pe.bucket = 'pending' AND la_pe.currency_code = w.currency_code
       LEFT JOIN ledger_accounts la_pt
         ON la_pt.owner_type = 'user' AND la_pt.owner_id = w.user_id AND la_pt.bucket = 'points' AND la_pt.currency_code = w.currency_code
       WHERE w.available_balance_minor <> COALESCE(la_av.balance_minor, 0)
          OR w.pending_balance_minor <> COALESCE(la_pe.balance_minor, 0)
          OR w.points_balance <> COALESCE(la_pt.balance_minor, 0)`
    );
    assert.equal(driftRes.rowCount, 0);

    // Recompute every ledger account's balance directly from immutable ledger_entries
    const accountEntryDriftRes = await db.query(
      `SELECT la.id, la.code, la.balance_minor
       FROM ledger_accounts la
       LEFT JOIN (
         SELECT ledger_account_id,
           SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END) AS debits,
           SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END) AS credits
         FROM ledger_entries
         GROUP BY ledger_account_id
       ) le ON le.ledger_account_id = la.id
       WHERE la.balance_minor <> CASE
         WHEN la.account_type IN ('asset', 'expense') THEN COALESCE(le.debits, 0) - COALESCE(le.credits, 0)
         ELSE COALESCE(le.credits, 0) - COALESCE(le.debits, 0)
       END`
    );
    assert.equal(accountEntryDriftRes.rowCount, 0);
  });

  it('7. Concurrent read workload (20 parallel calls) completes with 100% 200 OK and P95 latency < 500ms', async () => {
    const paths = [
      '/geo/countries',
      '/catalog/physical?country=TN&currency=TND&lang=ar',
      '/marketing/public-config',
      '/health/ready',
    ];
    const timings: number[] = [];

    await Promise.all(
      Array.from({ length: 20 }, async (_, i) => {
        const start = performance.now();
        const r = await req(paths[i % paths.length], {
          headers: { 'X-Forwarded-For': `198.51.100.${200 + (i % 40)}` },
        });
        timings.push(performance.now() - start);
        assert.equal(r.status, 200);
      })
    );

    timings.sort((a, b) => a - b);
    const p95 = timings[Math.floor(timings.length * 0.95) - 1] || timings[timings.length - 1];
    assert.ok(p95 < 500, `Expected P95 < 500ms, got ${p95.toFixed(1)}ms`);
  });
});
