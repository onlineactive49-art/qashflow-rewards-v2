import { ConflictException, Global, Injectable, Module } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { CryptoService } from '../crypto/crypto.module';
import { DatabaseService } from '../db/database.module';

export interface IdempotencyCheckResult<T> {
  replay: boolean;
  responseStatus?: number;
  responseBody?: T;
}

@Injectable()
export class IdempotencyService {
  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService
  ) {}

  hashPayload(payload: unknown): string {
    return this.crypto.sha256Hex(JSON.stringify(payload ?? {}));
  }

  /**
   * Reserves an idempotency key inside an open PostgreSQL transaction.
   * If already completed with the exact same request hash, returns { replay: true, responseBody }.
   * If reused with a different payload hash, throws 409 Conflict.
   */
  async reserveOrReplay<T>(
    client: PoolClient,
    params: {
      key: string;
      scope: string;
      actorId?: string | null;
      payload: unknown;
      ttlHours?: number;
    }
  ): Promise<IdempotencyCheckResult<T>> {
    const cleanKey = params.key.trim();
    if (!cleanKey || cleanKey.length > 128) {
      throw new ConflictException({
        code: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key header is required (1-128 characters)',
      });
    }
    const reqHash = this.hashPayload(params.payload);
    const ttlHours = params.ttlHours ?? 24;

    const existing = await client.query<{
      scope: string;
      actor_id: string | null;
      request_hash: string;
      response_status: number | null;
      response_body: T | null;
    }>(
      `SELECT scope, actor_id, request_hash, response_status, response_body
       FROM idempotency_keys
       WHERE key = $1
       FOR UPDATE`,
      [cleanKey]
    );

    if (existing.rowCount && existing.rowCount > 0) {
      const row = existing.rows[0];
      // Keys are global: a key stored for one actor must never replay its response to another one
      const sameActor = (row.actor_id || null) === (params.actorId || null);
      if (row.scope !== params.scope || row.request_hash !== reqHash || !sameActor) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
          message: 'This Idempotency-Key was already used for a different request payload',
        });
      }
      if (row.response_status !== null && row.response_body !== null) {
        return {
          replay: true,
          responseStatus: row.response_status,
          responseBody: row.response_body,
        };
      }
      throw new ConflictException({
        code: 'IDEMPOTENCY_IN_PROGRESS',
        message: 'A request with this Idempotency-Key is currently in progress',
      });
    }

    await client.query(
      `INSERT INTO idempotency_keys (key, scope, actor_id, request_hash, expires_at)
       VALUES ($1, $2, $3, $4, now() + ($5 || ' hours')::interval)`,
      [cleanKey, params.scope, params.actorId || null, reqHash, String(ttlHours)]
    );

    return { replay: false };
  }

  async saveResponse(
    client: PoolClient,
    key: string,
    statusCode: number,
    body: unknown
  ): Promise<void> {
    await client.query(
      `UPDATE idempotency_keys
       SET response_status = $2, response_body = $3::jsonb
       WHERE key = $1`,
      [key.trim(), statusCode, JSON.stringify(body)]
    );
  }
}

@Global()
@Module({
  providers: [IdempotencyService],
  exports: [IdempotencyService],
})
export class IdempotencyModule {}
