import test from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { createConfiguredApp } from '../main';
import { DatabaseService } from '../common/db/database.module';
import { IdempotencyService } from '../common/idempotency/idempotency.module';

let app: INestApplication;
let baseUrl: string;

async function apiJson<T = Record<string, unknown>>(
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
): Promise<{ status: number; json: { success: boolean; data?: T; error?: { code: string } } }> {
  const resp = await fetch(`${baseUrl}/api/v1${path}`, {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  return { status: resp.status, json: (await resp.json()) as never };
}

test('Phase 8 regression suite: security & correctness fixes', async (t) => {
  app = await createConfiguredApp();
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  const db = app.get(DatabaseService);
  const idem = app.get(IdempotencyService);
  const suffix = crypto.randomBytes(4).toString('hex');

  try {
    await t.test('1. Concurrent refresh with one token: exactly one rotation wins, no forked session', async () => {
      const reg = await apiJson<{ refreshToken: string }>('/auth/register', {
        method: 'POST',
        body: { email: `p8_refresh_${suffix}@qashflow.test`, password: 'StrongPass#2026', fullName: 'Phase Eight', countryCode: 'TN' },
      });
      assert.equal(reg.status, 201);
      const token = reg.json.data!.refreshToken;

      const results = await Promise.all(
        Array.from({ length: 5 }, () => apiJson('/auth/refresh', { method: 'POST', body: { refreshToken: token } }))
      );
      const ok = results.filter((r) => r.status === 200);
      assert.equal(ok.length, 1, `expected a single successful rotation, got ${ok.length}`);
    });

    await t.test('2. Registration country follows the CDN geo header, not the client-chosen code', async () => {
      const reg = await apiJson<{ user: { countryCode: string } }>('/auth/register', {
        method: 'POST',
        headers: { 'CF-IPCountry': 'SA' },
        body: { email: `p8_geo_${suffix}@qashflow.test`, password: 'StrongPass#2026', fullName: 'Geo User', countryCode: 'TN' },
      });
      assert.equal(reg.status, 201);
      assert.equal(reg.json.data!.user.countryCode, 'SA');
    });

    await t.test('3. Spoofed X-Forwarded-For does not grant a fresh rate-limit bucket', async () => {
      // Simulates nginx: the client rotates a forged left-most entry, nginx appends the real address last.
      // Exhaust the per-IP login limit (service-level: 25/min) - the forged part must be ignored.
      let limited = false;
      for (let i = 0; i < 40 && !limited; i++) {
        const r = await apiJson('/auth/login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': `203.0.113.${i}, 198.51.100.${(Number.parseInt(suffix, 16) % 200) + 1}` },
          body: { email: `nobody_${suffix}@qashflow.test`, password: 'wrong' },
        });
        if (r.status === 429) limited = true;
      }
      assert.ok(limited, 'rate limit must still trigger when X-Forwarded-For is rotated');
    });

    await t.test('4. An idempotency key stored for one actor never replays to another actor', async () => {
      const key = `p8_idem_${suffix}`;
      const actorA = crypto.randomUUID();
      const actorB = crypto.randomUUID();
      await db.withTransaction(async (c) => {
        await idem.reserveOrReplay(c, { key, scope: 'p8:test', actorId: actorA, payload: { x: 1 } });
        await idem.saveResponse(c, key, 200, { secret: 'actor-a-data' });
      });
      await assert.rejects(
        db.withTransaction((c) => idem.reserveOrReplay(c, { key, scope: 'p8:test', actorId: actorB, payload: { x: 1 } })),
        /different request payload/
      );
      const replay = await db.withTransaction((c) =>
        idem.reserveOrReplay<{ secret: string }>(c, { key, scope: 'p8:test', actorId: actorA, payload: { x: 1 } })
      );
      assert.equal(replay.replay, true);
      assert.equal(replay.responseBody?.secret, 'actor-a-data');
    });
  } finally {
    await app.close();
  }
});
