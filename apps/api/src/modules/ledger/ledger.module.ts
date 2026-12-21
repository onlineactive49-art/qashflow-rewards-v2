import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { convertUsdMinorToDisplay, type LanguageCode, type WalletSummaryDto } from '@qashflow/shared';
import { DatabaseService } from '../../common/db/database.module';
import { IdempotencyService } from '../../common/idempotency/idempotency.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import { UserAuthGuard, type AuthenticatedUserRequest } from '../auth/auth.guards';

export interface LedgerPostingLine {
  accountCode: string;
  direction: 'debit' | 'credit';
  amountMinor: number;
}

export interface PostedLedgerResult {
  transactionId: string;
  idempotencyKey: string;
  amountMinor: number;
  replayed: boolean;
}

@Injectable()
export class LedgerService {
  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    private readonly geo: GeoService
  ) {}

  userAccountCode(userId: string, bucket: 'AVAILABLE' | 'PENDING' | 'REVERSED' | 'POINTS'): string {
    return `USR:${userId}:${bucket}:USD`;
  }

  /**
   * Ensures a user has a USD base wallet and its 4 double-entry ledger accounts.
   */
  async ensureUserWalletAndAccounts(client: PoolClient, userId: string): Promise<string> {
    const walletRes = await client.query<{ id: string }>(
      `INSERT INTO wallets (user_id, currency_code)
       VALUES ($1, 'USD')
       ON CONFLICT (user_id, currency_code) DO UPDATE SET updated_at = wallets.updated_at
       RETURNING id`,
      [userId]
    );

    const accounts: Array<{ bucket: 'AVAILABLE' | 'PENDING' | 'REVERSED' | 'POINTS'; dbBucket: string; type: string }> = [
      { bucket: 'AVAILABLE', dbBucket: 'available', type: 'liability' },
      { bucket: 'PENDING', dbBucket: 'pending', type: 'liability' },
      { bucket: 'REVERSED', dbBucket: 'reversed', type: 'equity' },
      { bucket: 'POINTS', dbBucket: 'points', type: 'liability' },
    ];

    for (const acc of accounts) {
      await client.query(
        `INSERT INTO ledger_accounts (code, owner_type, owner_id, account_type, bucket, currency_code)
         VALUES ($1, 'user', $2, $3, $4, 'USD')
         ON CONFLICT (code) DO NOTHING`,
        [this.userAccountCode(userId, acc.bucket), userId, acc.type, acc.dbBucket]
      );
    }

    return walletRes.rows[0].id;
  }

  /**
   * Core atomic double-entry posting engine.
   * - Validates SUM(debit) === SUM(credit) in code AND reinforced by PostgreSQL deferred constraint trigger.
   * - Locks ledger_accounts in deterministic code order (prevents deadlocks).
   * - Enforces non-negative balance on user liability buckets (prevents double-spend).
   * - Synchronizes materialized wallets projection within the exact same ACID transaction.
   */
  async postBalancedTransaction(
    client: PoolClient,
    params: {
      idempotencyKey: string;
      scope: string;
      userId?: string | null;
      txType: string;
      status?: 'posted' | 'pending' | 'reversed';
      referenceType?: string | null;
      referenceId?: string | null;
      description: string;
      metadata?: Record<string, unknown>;
      lines: LedgerPostingLine[];
    }
  ): Promise<PostedLedgerResult> {
    if (params.lines.length < 2) {
      throw new BadRequestException({
        code: 'INVALID_LEDGER_LINES',
        message: 'A double-entry transaction requires at least 2 posting lines',
      });
    }

    let totalDebit = 0;
    let totalCredit = 0;
    for (const line of params.lines) {
      if (!Number.isInteger(line.amountMinor) || line.amountMinor <= 0) {
        throw new BadRequestException({
          code: 'INVALID_LEDGER_AMOUNT',
          message: 'All ledger entry amounts must be positive integer minor units',
        });
      }
      if (line.direction === 'debit') totalDebit += line.amountMinor;
      else totalCredit += line.amountMinor;
    }

    if (totalDebit !== totalCredit) {
      throw new BadRequestException({
        code: 'UNBALANCED_LEDGER_TRANSACTION',
        message: `Unbalanced double-entry posting: debits=${totalDebit}, credits=${totalCredit}`,
      });
    }

    const idem = await this.idempotency.reserveOrReplay<PostedLedgerResult>(client, {
      key: params.idempotencyKey,
      scope: params.scope,
      actorId: params.userId || null,
      payload: {
        txType: params.txType,
        userId: params.userId || null,
        lines: params.lines,
        referenceType: params.referenceType || null,
        referenceId: params.referenceId || null,
      },
    });
    if (idem.replay && idem.responseBody) {
      return { ...idem.responseBody, replayed: true };
    }

    // Lock involved accounts in sorted deterministic order to prevent deadlocks
    const uniqueCodes = Array.from(new Set(params.lines.map((l) => l.accountCode))).sort();
    const accRes = await client.query<{
      id: string;
      code: string;
      owner_type: string;
      owner_id: string | null;
      account_type: string;
      bucket: string;
      balance_minor: string;
    }>(
      `SELECT id, code, owner_type, owner_id, account_type, bucket, balance_minor
       FROM ledger_accounts
       WHERE code = ANY($1::varchar[])
       ORDER BY code ASC
       FOR UPDATE`,
      [uniqueCodes]
    );

    const accountMap = new Map(accRes.rows.map((r) => [r.code, { ...r, bal: BigInt(r.balance_minor) }]));
    for (const code of uniqueCodes) {
      if (!accountMap.has(code)) {
        throw new BadRequestException({
          code: 'LEDGER_ACCOUNT_NOT_FOUND',
          message: `Ledger account not found: ${code}`,
        });
      }
    }

    const txRes = await client.query<{ id: string }>(
      `INSERT INTO transactions
         (idempotency_key, user_id, tx_type, status, reference_type, reference_id, amount_minor, currency_code, description, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'USD',$8,$9::jsonb)
       RETURNING id`,
      [
        params.idempotencyKey.trim(),
        params.userId || null,
        params.txType,
        params.status || 'posted',
        params.referenceType || null,
        params.referenceId || null,
        totalDebit,
        params.description,
        JSON.stringify(params.metadata || {}),
      ]
    );
    const transactionId = txRes.rows[0].id;

    // Track wallet bucket deltas per user
    const walletDeltas = new Map<
      string,
      { available: bigint; pending: bigint; reversed: bigint; points: bigint }
    >();

    for (const line of params.lines) {
      const acc = accountMap.get(line.accountCode)!;
      const amt = BigInt(line.amountMinor);

      // Standard accounting normal-balance sign:
      // Asset & Expense increase on DEBIT, decrease on CREDIT
      // Liability, Revenue & Equity increase on CREDIT, decrease on DEBIT
      const isDebitNormal = acc.account_type === 'asset' || acc.account_type === 'expense';
      const delta =
        (isDebitNormal && line.direction === 'debit') || (!isDebitNormal && line.direction === 'credit')
          ? amt
          : -amt;

      const nextBal = acc.bal + delta;

      if (acc.owner_type === 'user' && (acc.bucket === 'available' || acc.bucket === 'pending') && nextBal < 0n) {
        throw new ConflictException({
          code: 'INSUFFICIENT_BALANCE',
          message: `Insufficient ${acc.bucket} balance for transaction`,
          details: { bucket: acc.bucket, currentMinor: Number(acc.bal), attemptedMinor: line.amountMinor },
        });
      }

      acc.bal = nextBal;

      await client.query(
        `UPDATE ledger_accounts SET balance_minor = $2 WHERE id = $1`,
        [acc.id, nextBal.toString()]
      );

      await client.query(
        `INSERT INTO ledger_entries
           (transaction_id, ledger_account_id, direction, amount_minor, currency_code, balance_after_minor)
         VALUES ($1,$2,$3,$4,'USD',$5)`,
        [transactionId, acc.id, line.direction, line.amountMinor, nextBal.toString()]
      );

      if (acc.owner_type === 'user' && acc.owner_id) {
        const current = walletDeltas.get(acc.owner_id) || {
          available: 0n,
          pending: 0n,
          reversed: 0n,
          points: 0n,
        };
        if (acc.bucket === 'available') current.available += delta;
        if (acc.bucket === 'pending') current.pending += delta;
        if (acc.bucket === 'reversed') current.reversed += delta;
        if (acc.bucket === 'points') current.points += delta;
        walletDeltas.set(acc.owner_id, current);
      }
    }

    // Update wallets materialized projections in deterministic userId order
    for (const uid of Array.from(walletDeltas.keys()).sort()) {
      const d = walletDeltas.get(uid)!;
      await client.query(
        `UPDATE wallets
         SET available_balance_minor = available_balance_minor + $2,
             pending_balance_minor   = pending_balance_minor + $3,
             reversed_balance_minor  = reversed_balance_minor + $4,
             points_balance          = points_balance + $5,
             version                 = version + 1,
             updated_at              = now()
         WHERE user_id = $1 AND currency_code = 'USD'`,
        [uid, d.available.toString(), d.pending.toString(), d.reversed.toString(), d.points.toString()]
      );
    }

    const result: PostedLedgerResult = {
      transactionId,
      idempotencyKey: params.idempotencyKey.trim(),
      amountMinor: totalDebit,
      replayed: false,
    };

    await this.idempotency.saveResponse(client, params.idempotencyKey, 200, result);
    return result;
  }

  /**
   * Credit a pending reward/commission (Debit SYS:COMMISSION_EXPENSE, Credit USR:PENDING).
   */
  async creditPendingCommission(params: {
    idempotencyKey: string;
    userId: string;
    amountMinor: number;
    txType: string;
    description: string;
    referenceType?: string;
    referenceId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<PostedLedgerResult> {
    return this.db.withTransaction(async (client) => {
      await this.ensureUserWalletAndAccounts(client, params.userId);
      return this.postBalancedTransaction(client, {
        idempotencyKey: params.idempotencyKey,
        scope: 'ledger:credit_pending',
        userId: params.userId,
        txType: params.txType,
        status: 'pending',
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        description: params.description,
        metadata: params.metadata,
        lines: [
          { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'debit', amountMinor: params.amountMinor },
          { accountCode: this.userAccountCode(params.userId, 'PENDING'), direction: 'credit', amountMinor: params.amountMinor },
        ],
      });
    });
  }

  /**
   * Move cleared earnings from Pending -> Available after hold/refund window expires.
   */
  async clearPendingToAvailable(params: {
    idempotencyKey: string;
    userId: string;
    amountMinor: number;
    description: string;
    referenceType?: string;
    referenceId?: string;
  }): Promise<PostedLedgerResult> {
    return this.db.withTransaction(async (client) => {
      await this.ensureUserWalletAndAccounts(client, params.userId);
      return this.postBalancedTransaction(client, {
        idempotencyKey: params.idempotencyKey,
        scope: 'ledger:clear_pending',
        userId: params.userId,
        txType: 'commission_cleared',
        status: 'posted',
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        description: params.description,
        lines: [
          { accountCode: this.userAccountCode(params.userId, 'PENDING'), direction: 'debit', amountMinor: params.amountMinor },
          { accountCode: this.userAccountCode(params.userId, 'AVAILABLE'), direction: 'credit', amountMinor: params.amountMinor },
        ],
      });
    });
  }

  /**
   * Reverse pending earnings (e.g. COD return / digital refund / CPA chargeback).
   * Debits USR:PENDING, Credits SYS:COMMISSION_EXPENSE, and records reversal memo in USR:REVERSED vs SYS:COMMISSION_EXPENSE.
   */
  async reversePendingCommission(params: {
    idempotencyKey: string;
    userId: string;
    amountMinor: number;
    description: string;
    referenceType?: string;
    referenceId?: string;
  }): Promise<PostedLedgerResult> {
    return this.db.withTransaction(async (client) => {
      await this.ensureUserWalletAndAccounts(client, params.userId);
      const posted = await this.postBalancedTransaction(client, {
        idempotencyKey: params.idempotencyKey,
        scope: 'ledger:reverse_pending',
        userId: params.userId,
        txType: 'commission_reversal',
        status: 'reversed',
        referenceType: params.referenceType,
        referenceId: params.referenceId,
        description: params.description,
        lines: [
          { accountCode: this.userAccountCode(params.userId, 'PENDING'), direction: 'debit', amountMinor: params.amountMinor },
          { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'credit', amountMinor: params.amountMinor },
        ],
      });
      if (!posted.replayed) {
        await client.query(
          `UPDATE wallets SET reversed_balance_minor = reversed_balance_minor + $2, updated_at = now()
           WHERE user_id = $1 AND currency_code = 'USD'`,
          [params.userId, params.amountMinor]
        );
      }
      return posted;
    });
  }

  /**
   * Hold available balance for withdrawal (Debit USR:AVAILABLE, Credit SYS:PAYOUT_CLEARING + optional SYS:WITHDRAWAL_FEES).
   */
  async holdAvailableForPayout(params: {
    idempotencyKey: string;
    userId: string;
    grossAmountMinor: number;
    feeMinor: number;
    description: string;
    referenceId?: string;
  }): Promise<PostedLedgerResult> {
    const netMinor = params.grossAmountMinor - params.feeMinor;
    if (netMinor <= 0) {
      throw new BadRequestException({ code: 'INVALID_PAYOUT_AMOUNT', message: 'Net payout must be positive' });
    }
    const lines: LedgerPostingLine[] = [
      { accountCode: this.userAccountCode(params.userId, 'AVAILABLE'), direction: 'debit', amountMinor: params.grossAmountMinor },
      { accountCode: 'SYS:PAYOUT_CLEARING:USD', direction: 'credit', amountMinor: netMinor },
    ];
    if (params.feeMinor > 0) {
      lines.push({ accountCode: 'SYS:WITHDRAWAL_FEES:USD', direction: 'credit', amountMinor: params.feeMinor });
    }

    return this.db.withTransaction(async (client) => {
      await this.ensureUserWalletAndAccounts(client, params.userId);
      return this.postBalancedTransaction(client, {
        idempotencyKey: params.idempotencyKey,
        scope: 'ledger:payout_hold',
        userId: params.userId,
        txType: 'payout_request',
        status: 'pending',
        referenceType: 'payout_request',
        referenceId: params.referenceId,
        description: params.description,
        lines,
      });
    });
  }

  /**
   * Audited admin adjustment (credit or debit on available/pending/points).
   */
  async postAdminAdjustment(params: {
    idempotencyKey: string;
    userId: string;
    bucket: 'AVAILABLE' | 'PENDING' | 'POINTS';
    direction: 'credit' | 'debit';
    amountMinor: number;
    reason: string;
    adminId: string;
  }): Promise<PostedLedgerResult> {
    const userAcc = this.userAccountCode(params.userId, params.bucket);
    const sysAcc = params.bucket === 'POINTS' ? 'SYS:POINTS_POOL:USD' : 'SYS:COMMISSION_EXPENSE:USD';
    const lines: LedgerPostingLine[] =
      params.direction === 'credit'
        ? [
            { accountCode: sysAcc, direction: 'debit', amountMinor: params.amountMinor },
            { accountCode: userAcc, direction: 'credit', amountMinor: params.amountMinor },
          ]
        : [
            { accountCode: userAcc, direction: 'debit', amountMinor: params.amountMinor },
            { accountCode: sysAcc, direction: 'credit', amountMinor: params.amountMinor },
          ];

    return this.db.withTransaction(async (client) => {
      await this.ensureUserWalletAndAccounts(client, params.userId);
      return this.postBalancedTransaction(client, {
        idempotencyKey: params.idempotencyKey,
        scope: 'admin:ledger_adjustment',
        userId: params.userId,
        txType: 'admin_adjustment',
        status: 'posted',
        description: `Admin adjustment (${params.bucket} ${params.direction}): ${params.reason}`,
        metadata: { adminId: params.adminId, bucket: params.bucket, direction: params.direction, reason: params.reason },
        lines,
      });
    });
  }

  /**
   * System-wide double-entry reconciliation invariant check.
   */
  async reconcileSystem(): Promise<{
    balanced: boolean;
    totalDebitsMinor: number;
    totalCreditsMinor: number;
    ledgerEntriesCount: number;
    walletMismatches: number;
  }> {
    const [totalsRes, mismatchRes] = await Promise.all([
      this.db.query<{ debits: string; credits: string; cnt: string }>(
        `SELECT
           COALESCE(SUM(CASE WHEN direction = 'debit'  THEN amount_minor ELSE 0 END), 0) AS debits,
           COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END), 0) AS credits,
           COUNT(*) AS cnt
         FROM ledger_entries`
      ),
      this.db.query<{ mismatches: string }>(
        `SELECT COUNT(*) AS mismatches
         FROM wallets w
         JOIN ledger_accounts la_av ON la_av.owner_id = w.user_id AND la_av.bucket = 'available' AND la_av.currency_code = w.currency_code
         JOIN ledger_accounts la_pe ON la_pe.owner_id = w.user_id AND la_pe.bucket = 'pending'   AND la_pe.currency_code = w.currency_code
         WHERE w.available_balance_minor <> la_av.balance_minor
            OR w.pending_balance_minor   <> la_pe.balance_minor`
      ),
    ]);

    const debits = Number(totalsRes.rows[0]?.debits || 0);
    const credits = Number(totalsRes.rows[0]?.credits || 0);
    const mismatches = Number(mismatchRes.rows[0]?.mismatches || 0);

    return {
      balanced: debits === credits && mismatches === 0,
      totalDebitsMinor: debits,
      totalCreditsMinor: credits,
      ledgerEntriesCount: Number(totalsRes.rows[0]?.cnt || 0),
      walletMismatches: mismatches,
    };
  }

  async getWalletSummary(userId: string): Promise<WalletSummaryDto> {
    const res = await this.db.query<{
      wallet_id: string;
      available_balance_minor: string;
      pending_balance_minor: string;
      reversed_balance_minor: string;
      points_balance: string;
      language_code: string;
      preferred_currency_code: string;
    }>(
      `SELECT w.id AS wallet_id, w.available_balance_minor, w.pending_balance_minor,
              w.reversed_balance_minor, w.points_balance,
              p.language_code, p.preferred_currency_code
       FROM wallets w
       JOIN user_profiles p ON p.user_id = w.user_id
       WHERE w.user_id = $1 AND w.currency_code = 'USD'`,
      [userId]
    );

    if (!res.rowCount) {
      await this.db.withTransaction((c) => this.ensureUserWalletAndAccounts(c, userId));
      return this.getWalletSummary(userId);
    }

    const row = res.rows[0];
    const lang = (row.language_code.trim() as LanguageCode) || 'ar';
    const curr = await this.geo.getCurrencyOrDefault(row.preferred_currency_code.trim());
    const availableMinor = Number(row.available_balance_minor);
    const pendingMinor = Number(row.pending_balance_minor);
    const reversedMinor = Number(row.reversed_balance_minor);

    return {
      walletId: row.wallet_id,
      baseCurrency: 'USD',
      displayCurrency: curr.code,
      displaySymbol: lang === 'ar' ? curr.symbolAr : curr.symbolLatin,
      displayDecimals: curr.decimalPlaces,
      fxRateToDisplay: curr.ratePerUsd,
      availableMinor,
      pendingMinor,
      reversedMinor,
      pointsBalance: Number(row.points_balance),
      availableDisplayFormatted: convertUsdMinorToDisplay(availableMinor, curr, lang).formatted,
      pendingDisplayFormatted: convertUsdMinorToDisplay(pendingMinor, curr, lang).formatted,
      reversedDisplayFormatted: convertUsdMinorToDisplay(reversedMinor, curr, lang).formatted,
    };
  }

  async listUserTransactions(userId: string, page = 1, limit = 20, txType?: string) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const offset = (safePage - 1) * safeLimit;
    const params: unknown[] = [userId];
    let filterSql = '';
    if (txType && txType !== 'all') {
      params.push(txType);
      filterSql = ` AND tx_type = $${params.length}`;
    }

    const [countRes, rowsRes] = await Promise.all([
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = $1${filterSql}`,
        params
      ),
      this.db.query<{
        id: string;
        tx_type: string;
        status: string;
        amount_minor: string;
        currency_code: string;
        description: string;
        reference_type: string | null;
        reference_id: string | null;
        created_at: Date;
      }>(
        `SELECT id, tx_type, status, amount_minor, currency_code, description, reference_type, reference_id, created_at
         FROM transactions
         WHERE user_id = $1${filterSql}
         ORDER BY created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, safeLimit, offset]
      ),
    ]);

    return {
      __withMeta: true,
      data: rowsRes.rows.map((r) => ({
        id: r.id,
        txType: r.tx_type,
        status: r.status,
        amountMinor: Number(r.amount_minor),
        currencyCode: r.currency_code.trim(),
        description: r.description,
        referenceType: r.reference_type,
        referenceId: r.reference_id,
        createdAt: r.created_at.toISOString(),
      })),
      meta: {
        page: safePage,
        limit: safeLimit,
        total: Number(countRes.rows[0]?.cnt || 0),
      },
    };
  }
}

@Controller('wallet')
@UseGuards(UserAuthGuard)
export class WalletController {
  constructor(private readonly ledger: LedgerService) {}

  @Get('summary')
  getSummary(@Req() req: AuthenticatedUserRequest) {
    return this.ledger.getWalletSummary(req.authUser.userId);
  }

  @Get('transactions')
  getTransactions(
    @Req() req: AuthenticatedUserRequest,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string
  ) {
    return this.ledger.listUserTransactions(
      req.authUser.userId,
      Number(page || 1),
      Number(limit || 20),
      type
    );
  }
}

@Module({
  imports: [GeoModule],
  controllers: [WalletController],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
