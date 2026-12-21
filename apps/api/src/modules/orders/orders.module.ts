import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  GoneException,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import * as crypto from 'crypto';
import type { Request, Response } from 'express';
import * as jwt from 'jsonwebtoken';
import type { PoolClient } from 'pg';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { ADMIN_PERMISSIONS } from '@qashflow/shared';
import { ENV } from '../../common/config/env';
import { CryptoService } from '../../common/crypto/crypto.module';
import { DatabaseService } from '../../common/db/database.module';
import { IdempotencyService } from '../../common/idempotency/idempotency.module';
import { PrivateStorageService } from '../../common/storage/storage.module';
import { AdminModule, AuditLogService } from '../admin/admin.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  UserAuthGuard,
  type AuthenticatedAdminRequest,
  type AuthenticatedUserRequest,
  type UserJwtPayload,
} from '../auth/auth.guards';
import { computeSellerCommissionMinor } from '../catalog/catalog.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import { LedgerModule, LedgerService } from '../ledger/ledger.module';
import { FraudEngineService } from '../fraud/fraud.module';

class CreatePhysicalOrderDto {
  @IsUUID()
  productId!: string;

  @IsInt()
  @Min(1)
  @Max(50)
  quantity!: number;

  @IsString()
  @Length(2, 2)
  countryCode!: string;

  @IsString()
  @Length(2, 120)
  customerName!: string;

  @IsString()
  @Length(6, 32)
  customerPhone!: string;

  @IsOptional()
  @IsEmail()
  customerEmail?: string;

  @IsString()
  @Length(2, 100)
  customerCity!: string;

  @IsString()
  @Length(4, 500)
  customerAddress!: string;

  @IsOptional()
  @IsString()
  @Length(3, 32)
  affiliateLinkCode?: string;

  /**
   * When an authenticated marketer submits an external customer's COD order from their dashboard.
   */
  @IsOptional()
  @IsBoolean()
  asMarketerForCustomer?: boolean;
}

class CreateDigitalOrderDto {
  @IsUUID()
  productId!: string;

  @IsString()
  @Length(2, 2)
  countryCode!: string;

  @IsString()
  @Length(2, 120)
  customerName!: string;

  @IsString()
  @Length(6, 32)
  customerPhone!: string;

  @IsEmail()
  customerEmail!: string;

  @IsOptional()
  @IsString()
  @Length(3, 32)
  affiliateLinkCode?: string;
}

class CreateServiceOrderDto {
  @IsUUID()
  serviceId!: string;

  @IsString()
  @Length(2, 2)
  countryCode!: string;

  @IsString()
  @Length(2, 120)
  customerName!: string;

  @IsString()
  @Length(6, 32)
  customerPhone!: string;

  @IsEmail()
  customerEmail!: string;

  @IsObject()
  serviceBrief!: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @Length(3, 32)
  affiliateLinkCode?: string;
}

class ConfirmPaymentDto {
  @IsString()
  @Length(3, 128)
  paymentReference!: string;

  @IsOptional()
  @IsString()
  note?: string;
}

class CreateShipmentDto {
  @IsString()
  @Length(2, 80)
  carrierName!: string;

  @IsString()
  @Length(3, 120)
  trackingNumber!: string;

  @IsOptional()
  @IsString()
  trackingUrl?: string;

  @IsOptional()
  @IsIn(['label_created', 'picked_up', 'in_transit', 'out_for_delivery'])
  shipmentStatus?: 'label_created' | 'picked_up' | 'in_transit' | 'out_for_delivery';
}

class UpdateOrderStatusDto {
  @IsIn([
    'confirmed',
    'processing',
    'shipped',
    'delivered',
    'completed',
    'cancelled',
    'returned',
    'refunded',
  ])
  status!:
    | 'confirmed'
    | 'processing'
    | 'shipped'
    | 'delivered'
    | 'completed'
    | 'cancelled'
    | 'returned'
    | 'refunded';

  @IsOptional()
  @IsString()
  @Length(2, 300)
  reason?: string;
}

interface AffiliateCommissionSettings {
  enabled: boolean;
  maxLevels: number;
  level1Pct: number;
  level2Pct: number;
  level3Pct: number;
  maxMarginAllocationPct: number;
  codClearingHours: number;
  digitalRefundWindowDays: number;
}

function tryExtractOptionalUserId(req: Request): string | null {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    const decoded = jwt.verify(header.slice(7).trim(), ENV.JWT_ACCESS_SECRET) as UserJwtPayload;
    if (decoded.actorType === 'user' && decoded.sub) return decoded.sub;
    return null;
  } catch {
    return null;
  }
}

function generateOrderNumber(): string {
  const year = new Date().getUTCFullYear();
  const suffix = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
  return `QF-${year}-${suffix}`;
}

/**
 * Multi-Level Sales Commission Engine (V2.0):
 * - Strictly tied to verified real commercial sales (delivered COD, paid digital, completed paid service).
 * - ZERO signup bonus, ZERO deposit/pack recruitment commissions.
 * - Enforces total payout cap <= maxMarginAllocationPct of eligible sale margin.
 * - All movements execute through atomic Double-Entry Ledger postings.
 * - Supports full atomic reversal on COD returns, digital refunds, and cancellations.
 */
@Injectable()
export class CommissionEngineService {
  constructor(
    private readonly db: DatabaseService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditLogService
  ) {}

  async getSettings(client: PoolClient): Promise<AffiliateCommissionSettings> {
    const res = await client.query<{ value: Partial<AffiliateCommissionSettings> }>(
      `SELECT value FROM system_settings WHERE key = 'affiliate'`
    );
    const raw = res.rows[0]?.value || {};
    return {
      enabled: raw.enabled ?? true,
      maxLevels: Number(raw.maxLevels ?? 3),
      level1Pct: Number(raw.level1Pct ?? 10),
      level2Pct: Number(raw.level2Pct ?? 5),
      level3Pct: Number(raw.level3Pct ?? 2),
      maxMarginAllocationPct: Number(raw.maxMarginAllocationPct ?? 85),
      codClearingHours: Number(raw.codClearingHours ?? 48),
      digitalRefundWindowDays: Number(raw.digitalRefundWindowDays ?? 7),
    };
  }

  /**
   * Posts Seller + up to 3-level Sales Referral commissions into Pending inside the caller's ACID transaction.
   */
  async postSaleCommissions(
    client: PoolClient,
    orderId: string
  ): Promise<{
    posted: boolean;
    reason?: string;
    sellerCommissionMinor: number;
    referralCommissions: Array<{ beneficiaryUserId: string; level: number; amountMinor: number }>;
  }> {
    const settings = await this.getSettings(client);
    if (!settings.enabled) {
      return { posted: false, reason: 'AFFILIATE_DISABLED', sellerCommissionMinor: 0, referralCommissions: [] };
    }

    const orderRes = await client.query<{
      id: string;
      order_number: string;
      order_type: string;
      buyer_user_id: string | null;
      affiliate_user_id: string | null;
      eligible_margin_minor: string;
      hold_until: Date | null;
    }>(
      `SELECT id, order_number, order_type, buyer_user_id, affiliate_user_id, eligible_margin_minor, hold_until
       FROM orders WHERE id = $1 FOR UPDATE`,
      [orderId]
    );
    const order = orderRes.rows[0];
    if (!order || !order.affiliate_user_id) {
      return { posted: false, reason: 'NO_AFFILIATE', sellerCommissionMinor: 0, referralCommissions: [] };
    }

    // Anti-fraud rule: block self-purchase commission gaming
    if (order.buyer_user_id && order.buyer_user_id === order.affiliate_user_id) {
      await client.query(
        `INSERT INTO fraud_flags (user_id, entity_type, entity_id, rule_code, severity, score_delta, signals)
         VALUES ($1, 'order', $2, 'SELF_REFERRAL_SIGNAL', 'medium', 25, $3::jsonb)`,
        [
          order.affiliate_user_id,
          order.id,
          JSON.stringify({ orderNumber: order.order_number, reason: 'buyer_user_id equals affiliate_user_id' }),
        ]
      );
      await client.query(
        `UPDATE orders SET risk_score = LEAST(100, risk_score + 25), updated_at = now() WHERE id = $1`,
        [order.id]
      );
      return { posted: false, reason: 'SELF_PURCHASE_BLOCKED', sellerCommissionMinor: 0, referralCommissions: [] };
    }

    // Idempotent check: already posted for this order
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM affiliate_commissions WHERE order_id = $1 AND user_id = $2`,
      [order.id, order.affiliate_user_id]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      return { posted: false, reason: 'ALREADY_POSTED', sellerCommissionMinor: 0, referralCommissions: [] };
    }

    const eligibleMarginMinor = Number(order.eligible_margin_minor);
    if (eligibleMarginMinor <= 0) {
      return { posted: false, reason: 'ZERO_ELIGIBLE_MARGIN', sellerCommissionMinor: 0, referralCommissions: [] };
    }

    const itemsRes = await client.query<{ seller_total: string }>(
      `SELECT COALESCE(SUM(unit_commission_minor * quantity), 0) AS seller_total
       FROM order_items WHERE order_id = $1`,
      [order.id]
    );
    const rawSellerComm = Number(itemsRes.rows[0]?.seller_total || 0);

    // Margin protection invariant: total seller + L1 + L2 + L3 <= maxMarginAllocationPct% of eligible margin
    const maxTotalPayoutMinor = Math.floor((eligibleMarginMinor * settings.maxMarginAllocationPct) / 100);
    const sellerCommissionMinor = Math.min(rawSellerComm, maxTotalPayoutMinor);
    let remainingCapMinor = Math.max(0, maxTotalPayoutMinor - sellerCommissionMinor);
    const referralBaseMarginMinor = Math.max(0, eligibleMarginMinor - sellerCommissionMinor);

    if (sellerCommissionMinor > 0) {
      await this.ledger.ensureUserWalletAndAccounts(client, order.affiliate_user_id);
      const sellerTx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `order_comm:${order.id}:${order.affiliate_user_id}`,
        scope: 'commission:order_seller',
        userId: order.affiliate_user_id,
        txType: order.order_type === 'service' ? 'service_commission' : 'affiliate_commission',
        status: 'pending',
        referenceType: 'order',
        referenceId: order.id,
        description: `Pending affiliate commission for order ${order.order_number}`,
        metadata: { orderNumber: order.order_number, orderType: order.order_type },
        lines: [
          { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'debit', amountMinor: sellerCommissionMinor },
          {
            accountCode: this.ledger.userAccountCode(order.affiliate_user_id, 'PENDING'),
            direction: 'credit',
            amountMinor: sellerCommissionMinor,
          },
        ],
      });

      await client.query(
        `INSERT INTO affiliate_commissions
           (order_id, user_id, currency_code, amount_minor, status, hold_until, pending_tx_id)
         VALUES ($1, $2, 'USD', $3, 'pending', $4, $5)
         ON CONFLICT (order_id, user_id) DO NOTHING`,
        [order.id, order.affiliate_user_id, sellerCommissionMinor, order.hold_until, sellerTx.transactionId]
      );
    }

    // 3-Level Sales Referral Commissions (Strictly from remaining verified-sale margin)
    const referralCommissions: Array<{ beneficiaryUserId: string; level: number; amountMinor: number }> = [];
    if (referralBaseMarginMinor > 0 && remainingCapMinor > 0 && settings.maxLevels > 0) {
      const uplines = await client.query<{ ancestor_user_id: string; level: number }>(
        `SELECT r.ancestor_user_id, r.level
         FROM referrals r
         JOIN users u ON u.id = r.ancestor_user_id
         WHERE r.descendant_user_id = $1
           AND r.level <= $2
           AND u.status = 'active'
         ORDER BY r.level ASC`,
        [order.affiliate_user_id, Math.min(3, settings.maxLevels)]
      );

      for (const up of uplines.rows) {
        const ratePct =
          up.level === 1 ? settings.level1Pct : up.level === 2 ? settings.level2Pct : settings.level3Pct;
        if (ratePct <= 0) continue;
        const rawRefAmount = Math.floor((referralBaseMarginMinor * ratePct) / 100);
        const amountMinor = Math.min(rawRefAmount, remainingCapMinor);
        if (amountMinor <= 0) continue;

        remainingCapMinor -= amountMinor;
        await this.ledger.ensureUserWalletAndAccounts(client, up.ancestor_user_id);

        const refTx = await this.ledger.postBalancedTransaction(client, {
          idempotencyKey: `ref_comm:${order.id}:L${up.level}:${up.ancestor_user_id}`,
          scope: 'commission:referral_sale',
          userId: up.ancestor_user_id,
          txType: 'referral_commission',
          status: 'pending',
          referenceType: 'order',
          referenceId: order.id,
          description: `Level ${up.level} sales referral commission for order ${order.order_number}`,
          metadata: {
            orderNumber: order.order_number,
            sourceUserId: order.affiliate_user_id,
            level: up.level,
            ratePct,
          },
          lines: [
            { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'debit', amountMinor },
            {
              accountCode: this.ledger.userAccountCode(up.ancestor_user_id, 'PENDING'),
              direction: 'credit',
              amountMinor,
            },
          ],
        });

        await client.query(
          `INSERT INTO referral_commissions
             (beneficiary_user_id, source_user_id, level, source_event_type, source_event_id,
              eligible_margin_minor, commission_rate_pct, amount_minor, currency_code, status, pending_tx_id)
           VALUES ($1,$2,$3,'order_sale',$4,$5,$6,$7,'USD','pending',$8)
           ON CONFLICT (source_event_type, source_event_id, beneficiary_user_id, level) DO NOTHING`,
          [
            up.ancestor_user_id,
            order.affiliate_user_id,
            up.level,
            order.id,
            referralBaseMarginMinor,
            ratePct,
            amountMinor,
            refTx.transactionId,
          ]
        );

        referralCommissions.push({ beneficiaryUserId: up.ancestor_user_id, level: up.level, amountMinor });
      }
    }

    return { posted: true, sellerCommissionMinor, referralCommissions };
  }

  /**
   * Atomically clears all pending Seller + L1/L2/L3 commissions for a given order from Pending -> Available.
   */
  async clearOrderCommissions(
    orderId: string,
    adminId: string,
    opts?: { forceNow?: boolean; ip?: string; userAgent?: string }
  ) {
    const forceNow = opts?.forceNow ?? true;
    const result = await this.db.withTransaction(async (client) => {
      const holdFilter = forceNow ? '' : 'AND (hold_until IS NULL OR hold_until <= now())';

      const affRes = await client.query<{ id: string; user_id: string; amount_minor: string }>(
        `SELECT id, user_id, amount_minor
         FROM affiliate_commissions
         WHERE order_id = $1 AND status = 'pending' ${holdFilter}
         FOR UPDATE`,
        [orderId]
      );

      let clearedSellerMinor = 0;
      for (const row of affRes.rows) {
        const amt = Number(row.amount_minor);
        await this.ledger.ensureUserWalletAndAccounts(client, row.user_id);
        const tx = await this.ledger.postBalancedTransaction(client, {
          idempotencyKey: `clear_aff:${row.id}`,
          scope: 'commission:clear_affiliate',
          userId: row.user_id,
          txType: 'commission_cleared',
          status: 'posted',
          referenceType: 'order',
          referenceId: orderId,
          description: `Cleared affiliate commission to Available balance`,
          lines: [
            { accountCode: this.ledger.userAccountCode(row.user_id, 'PENDING'), direction: 'debit', amountMinor: amt },
            { accountCode: this.ledger.userAccountCode(row.user_id, 'AVAILABLE'), direction: 'credit', amountMinor: amt },
          ],
        });
        await client.query(
          `UPDATE affiliate_commissions SET status = 'available', cleared_tx_id = $2, updated_at = now() WHERE id = $1`,
          [row.id, tx.transactionId]
        );
        clearedSellerMinor += amt;
      }

      const refRes = await client.query<{ id: string; beneficiary_user_id: string; amount_minor: string; level: number }>(
        `SELECT id, beneficiary_user_id, amount_minor, level
         FROM referral_commissions
         WHERE source_event_type = 'order_sale' AND source_event_id = $1 AND status = 'pending'
         FOR UPDATE`,
        [orderId]
      );

      let clearedReferralsMinor = 0;
      for (const row of refRes.rows) {
        const amt = Number(row.amount_minor);
        await this.ledger.ensureUserWalletAndAccounts(client, row.beneficiary_user_id);
        const tx = await this.ledger.postBalancedTransaction(client, {
          idempotencyKey: `clear_ref:${row.id}`,
          scope: 'commission:clear_referral',
          userId: row.beneficiary_user_id,
          txType: 'commission_cleared',
          status: 'posted',
          referenceType: 'order',
          referenceId: orderId,
          description: `Cleared Level ${row.level} referral commission to Available balance`,
          lines: [
            {
              accountCode: this.ledger.userAccountCode(row.beneficiary_user_id, 'PENDING'),
              direction: 'debit',
              amountMinor: amt,
            },
            {
              accountCode: this.ledger.userAccountCode(row.beneficiary_user_id, 'AVAILABLE'),
              direction: 'credit',
              amountMinor: amt,
            },
          ],
        });
        await client.query(
          `UPDATE referral_commissions SET status = 'available', cleared_tx_id = $2 WHERE id = $1`,
          [row.id, tx.transactionId]
        );
        clearedReferralsMinor += amt;
      }

      return {
        orderId,
        clearedSellerCount: affRes.rowCount || 0,
        clearedSellerMinor,
        clearedReferralsCount: refRes.rowCount || 0,
        clearedReferralsMinor,
      };
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: adminId,
      action: 'commissions.cleared_for_order',
      resourceType: 'orders',
      resourceId: orderId,
      afterState: result,
      ip: opts?.ip,
      userAgent: opts?.userAgent,
    });

    return result;
  }

  async clearAllDueCommissions(adminId: string, opts?: { ip?: string; userAgent?: string }) {
    const dueOrders = await this.db.query<{ order_id: string }>(
      `SELECT DISTINCT order_id
       FROM affiliate_commissions
       WHERE status = 'pending' AND (hold_until IS NULL OR hold_until <= now())`
    );
    const cleared = [];
    for (const row of dueOrders.rows) {
      cleared.push(await this.clearOrderCommissions(row.order_id, adminId, { ...opts, forceNow: false }));
    }
    return { ordersProcessed: cleared.length, details: cleared };
  }

  /**
   * Atomically reverses all Pending Seller + L1/L2/L3 commissions for a returned/refunded/cancelled order.
   */
  async reverseOrderCommissions(
    client: PoolClient,
    orderId: string,
    reason: string
  ): Promise<{ reversedSellerMinor: number; reversedReferralsMinor: number }> {
    const affRes = await client.query<{ id: string; user_id: string; amount_minor: string }>(
      `SELECT id, user_id, amount_minor
       FROM affiliate_commissions
       WHERE order_id = $1 AND status = 'pending'
       FOR UPDATE`,
      [orderId]
    );

    let reversedSellerMinor = 0;
    for (const row of affRes.rows) {
      const amt = Number(row.amount_minor);
      await this.ledger.ensureUserWalletAndAccounts(client, row.user_id);
      const tx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `rev_aff:${row.id}`,
        scope: 'commission:reverse_affiliate',
        userId: row.user_id,
        txType: 'commission_reversal',
        status: 'reversed',
        referenceType: 'order',
        referenceId: orderId,
        description: `Reversed affiliate commission (${reason})`,
        lines: [
          { accountCode: this.ledger.userAccountCode(row.user_id, 'PENDING'), direction: 'debit', amountMinor: amt },
          { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'credit', amountMinor: amt },
        ],
      });
      if (!tx.replayed) {
        await client.query(
          `UPDATE wallets SET reversed_balance_minor = reversed_balance_minor + $2, updated_at = now()
           WHERE user_id = $1 AND currency_code = 'USD'`,
          [row.user_id, amt]
        );
      }
      await client.query(
        `UPDATE affiliate_commissions SET status = 'reversed', reversal_tx_id = $2, updated_at = now() WHERE id = $1`,
        [row.id, tx.transactionId]
      );
      reversedSellerMinor += amt;
    }

    const refRes = await client.query<{ id: string; beneficiary_user_id: string; amount_minor: string; level: number }>(
      `SELECT id, beneficiary_user_id, amount_minor, level
       FROM referral_commissions
       WHERE source_event_type = 'order_sale' AND source_event_id = $1 AND status = 'pending'
       FOR UPDATE`,
      [orderId]
    );

    let reversedReferralsMinor = 0;
    for (const row of refRes.rows) {
      const amt = Number(row.amount_minor);
      await this.ledger.ensureUserWalletAndAccounts(client, row.beneficiary_user_id);
      const tx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `rev_ref:${row.id}`,
        scope: 'commission:reverse_referral',
        userId: row.beneficiary_user_id,
        txType: 'commission_reversal',
        status: 'reversed',
        referenceType: 'order',
        referenceId: orderId,
        description: `Reversed Level ${row.level} referral commission (${reason})`,
        lines: [
          {
            accountCode: this.ledger.userAccountCode(row.beneficiary_user_id, 'PENDING'),
            direction: 'debit',
            amountMinor: amt,
          },
          { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'credit', amountMinor: amt },
        ],
      });
      if (!tx.replayed) {
        await client.query(
          `UPDATE wallets SET reversed_balance_minor = reversed_balance_minor + $2, updated_at = now()
           WHERE user_id = $1 AND currency_code = 'USD'`,
          [row.beneficiary_user_id, amt]
        );
      }
      await client.query(
        `UPDATE referral_commissions SET status = 'reversed', reversal_tx_id = $2 WHERE id = $1`,
        [row.id, tx.transactionId]
      );
      reversedReferralsMinor += amt;
    }

    return { reversedSellerMinor, reversedReferralsMinor };
  }
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly geo: GeoService,
    private readonly cryptoService: CryptoService,
    private readonly idempotency: IdempotencyService,
    private readonly storage: PrivateStorageService,
    private readonly commissions: CommissionEngineService,
    private readonly audit: AuditLogService,
    private readonly fraud: FraudEngineService
  ) {}

  private async resolveAffiliateAttribution(
    client: PoolClient,
    params: {
      affiliateLinkCode?: string;
      optionalUserId: string | null;
      asMarketerForCustomer?: boolean;
    }
  ): Promise<{ affiliateLinkId: string | null; affiliateUserId: string | null; buyerUserId: string | null }> {
    if (params.affiliateLinkCode) {
      const lRes = await client.query<{ id: string; user_id: string }>(
        `SELECT l.id, l.user_id
         FROM affiliate_links l
         JOIN users u ON u.id = l.user_id
         WHERE UPPER(l.code) = $1 AND l.is_active = true AND u.status = 'active'`,
        [params.affiliateLinkCode.trim().toUpperCase()]
      );
      if (lRes.rowCount && lRes.rowCount > 0) {
        const link = lRes.rows[0];
        await client.query(`UPDATE affiliate_links SET orders_count = orders_count + 1 WHERE id = $1`, [link.id]);
        return {
          affiliateLinkId: link.id,
          affiliateUserId: link.user_id,
          buyerUserId: params.asMarketerForCustomer ? null : params.optionalUserId,
        };
      }
    }

    if (params.asMarketerForCustomer && params.optionalUserId) {
      return {
        affiliateLinkId: null,
        affiliateUserId: params.optionalUserId,
        buyerUserId: null,
      };
    }

    return {
      affiliateLinkId: null,
      affiliateUserId: null,
      buyerUserId: params.optionalUserId,
    };
  }

  async createPhysicalOrder(
    dto: CreatePhysicalOrderDto,
    idempotencyKey: string,
    optionalUserId: string | null
  ) {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header is required' });
    }
    const country = await this.geo.getCountryOrThrow(dto.countryCode);
    if (!country.isActive || !country.codEnabled) {
      throw new BadRequestException({
        code: 'COD_NOT_ENABLED_IN_COUNTRY',
        message: `Cash on Delivery is not enabled in ${country.code}`,
      });
    }
    const curr = await this.geo.getCurrencyOrDefault(country.defaultCurrencyCode);

    const result = await this.db.withTransaction(async (client) => {
      const idem = await this.idempotency.reserveOrReplay<Record<string, unknown>>(client, {
        key: idempotencyKey,
        scope: 'orders:create_physical',
        actorId: optionalUserId,
        payload: dto,
      });
      if (idem.replay && idem.responseBody) {
        return { ...idem.responseBody, replayed: true };
      }

      const prodRes = await client.query<{
        id: string;
        supplier_id: string;
        product_type: string;
        title_ar: string;
        title_en: string;
        supplier_cost_minor: string;
        selling_price_minor: string;
        affiliate_commission_type: string;
        affiliate_commission_value: string;
        stock_quantity: number | null;
        available_countries: string[];
        cod_allowed: boolean;
        status: string;
        approval_status: string;
      }>(
        `SELECT p.*, s.approval_status
         FROM products p
         JOIN suppliers s ON s.id = p.supplier_id
         WHERE p.id = $1
         FOR UPDATE OF p`,
        [dto.productId]
      );

      const prod = prodRes.rows[0];
      if (!prod || prod.product_type !== 'physical' || prod.status !== 'active' || prod.approval_status !== 'approved') {
        throw new NotFoundException({ code: 'PHYSICAL_PRODUCT_NOT_AVAILABLE', message: 'Active physical product not found' });
      }
      if (!prod.cod_allowed) {
        throw new BadRequestException({ code: 'COD_NOT_ALLOWED', message: 'COD is disabled for this product' });
      }
      const allowedCountries = prod.available_countries.map((c) => c.trim().toUpperCase());
      if (!allowedCountries.includes(country.code)) {
        throw new BadRequestException({
          code: 'PRODUCT_UNAVAILABLE_IN_COUNTRY',
          message: `Product is not available in ${country.code}`,
        });
      }
      if (prod.stock_quantity === null || prod.stock_quantity < dto.quantity) {
        throw new ConflictException({
          code: 'OUT_OF_STOCK',
          message: `Insufficient stock (available: ${prod.stock_quantity ?? 0})`,
        });
      }

      await client.query(
        `UPDATE products SET stock_quantity = stock_quantity - $2, updated_at = now() WHERE id = $1`,
        [prod.id, dto.quantity]
      );

      const attr = await this.resolveAffiliateAttribution(client, {
        affiliateLinkCode: dto.affiliateLinkCode,
        optionalUserId,
        asMarketerForCustomer: dto.asMarketerForCustomer,
      });

      const unitPriceMinor = Number(prod.selling_price_minor);
      const unitCostMinor = Number(prod.supplier_cost_minor);
      const unitCommMinor = computeSellerCommissionMinor({
        sellingPriceMinor: unitPriceMinor,
        commissionType: prod.affiliate_commission_type,
        commissionValue: Number(prod.affiliate_commission_value),
      });
      const subtotalMinor = unitPriceMinor * dto.quantity;
      const shippingMinor = country.defaultShippingFeeMinor;
      const totalMinor = subtotalMinor + shippingMinor;
      const eligibleMarginMinor = Math.max(0, (unitPriceMinor - unitCostMinor) * dto.quantity);
      const orderNumber = generateOrderNumber();

      const orderRes = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO orders
           (order_number, idempotency_key, order_type, buyer_user_id, affiliate_user_id, affiliate_link_id,
            country_code, currency_code, fx_rate_snapshot, subtotal_minor, shipping_minor, total_minor,
            eligible_margin_minor, payment_method, payment_status, order_status,
            customer_name, customer_phone, customer_email, customer_city, customer_address)
         VALUES ($1,$2,'physical',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'cod','unpaid','pending',$13,$14,$15,$16,$17)
         RETURNING id, created_at`,
        [
          orderNumber,
          idempotencyKey.trim(),
          attr.buyerUserId,
          attr.affiliateUserId,
          attr.affiliateLinkId,
          country.code,
          curr.code,
          curr.ratePerUsd,
          subtotalMinor,
          shippingMinor,
          totalMinor,
          eligibleMarginMinor,
          dto.customerName.trim(),
          dto.customerPhone.trim(),
          dto.customerEmail?.trim() || null,
          dto.customerCity.trim(),
          dto.customerAddress.trim(),
        ]
      );
      const orderId = orderRes.rows[0].id;

      await client.query(
        `INSERT INTO order_items
           (order_id, item_type, product_id, supplier_id, title_snapshot, quantity,
            unit_price_minor, unit_cost_minor, unit_commission_minor)
         VALUES ($1,'physical',$2,$3,$4,$5,$6,$7,$8)`,
        [orderId, prod.id, prod.supplier_id, prod.title_ar, dto.quantity, unitPriceMinor, unitCostMinor, unitCommMinor]
      );

      const response = {
        id: orderId,
        orderNumber,
        orderType: 'physical',
        paymentMethod: 'cod',
        paymentStatus: 'unpaid',
        orderStatus: 'pending',
        countryCode: country.code,
        currencyCode: curr.code,
        subtotalMinor,
        shippingMinor,
        totalMinor,
        expectedSellerCommissionMinor: unitCommMinor * dto.quantity,
        affiliateUserId: attr.affiliateUserId,
        createdAt: orderRes.rows[0].created_at.toISOString(),
      };

      await this.idempotency.saveResponse(client, idempotencyKey, 201, response);
      return { ...response, replayed: false };
    });

    const createdId = 'id' in result && typeof result.id === 'string' ? result.id : null;
    const createdAffiliateId =
      'affiliateUserId' in result && typeof result.affiliateUserId === 'string' ? result.affiliateUserId : null;

    if (!result.replayed && createdId) {
      await this.fraud
        .evaluateCodOrderCreation({
          orderId: createdId,
          affiliateUserId: createdAffiliateId,
          customerPhone: dto.customerPhone,
          countryCode: country.code,
        })
        .catch(() => {});
    }

    return result;
  }

  async createDigitalOrder(
    dto: CreateDigitalOrderDto,
    idempotencyKey: string,
    optionalUserId: string | null
  ) {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header is required' });
    }
    const country = await this.geo.getCountryOrThrow(dto.countryCode);
    const curr = await this.geo.getCurrencyOrDefault(country.defaultCurrencyCode);

    return this.db.withTransaction(async (client) => {
      const idem = await this.idempotency.reserveOrReplay<Record<string, unknown>>(client, {
        key: idempotencyKey,
        scope: 'orders:create_digital',
        actorId: optionalUserId,
        payload: dto,
      });
      if (idem.replay && idem.responseBody) {
        return { ...idem.responseBody, replayed: true };
      }

      const prodRes = await client.query<{
        id: string;
        supplier_id: string;
        product_type: string;
        title_ar: string;
        supplier_cost_minor: string;
        selling_price_minor: string;
        affiliate_commission_type: string;
        affiliate_commission_value: string;
        status: string;
        approval_status: string;
      }>(
        `SELECT p.*, s.approval_status
         FROM products p
         JOIN suppliers s ON s.id = p.supplier_id
         WHERE p.id = $1`,
        [dto.productId]
      );

      const prod = prodRes.rows[0];
      if (!prod || prod.product_type !== 'digital' || prod.status !== 'active' || prod.approval_status !== 'approved') {
        throw new NotFoundException({ code: 'DIGITAL_PRODUCT_NOT_AVAILABLE', message: 'Active digital product not found' });
      }

      const attr = await this.resolveAffiliateAttribution(client, {
        affiliateLinkCode: dto.affiliateLinkCode,
        optionalUserId,
      });

      const unitPriceMinor = Number(prod.selling_price_minor);
      const unitCostMinor = Number(prod.supplier_cost_minor);
      const unitCommMinor = computeSellerCommissionMinor({
        sellingPriceMinor: unitPriceMinor,
        commissionType: prod.affiliate_commission_type,
        commissionValue: Number(prod.affiliate_commission_value),
      });
      const eligibleMarginMinor = Math.max(0, unitPriceMinor - unitCostMinor);
      const orderNumber = generateOrderNumber();

      const orderRes = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO orders
           (order_number, idempotency_key, order_type, buyer_user_id, affiliate_user_id, affiliate_link_id,
            country_code, currency_code, fx_rate_snapshot, subtotal_minor, shipping_minor, total_minor,
            eligible_margin_minor, payment_method, payment_status, order_status,
            customer_name, customer_phone, customer_email)
         VALUES ($1,$2,'digital',$3,$4,$5,$6,$7,$8,$9,0,$9,$10,'online_gateway','unpaid','pending',$11,$12,$13)
         RETURNING id, created_at`,
        [
          orderNumber,
          idempotencyKey.trim(),
          attr.buyerUserId,
          attr.affiliateUserId,
          attr.affiliateLinkId,
          country.code,
          curr.code,
          curr.ratePerUsd,
          unitPriceMinor,
          eligibleMarginMinor,
          dto.customerName.trim(),
          dto.customerPhone.trim(),
          dto.customerEmail.trim(),
        ]
      );
      const orderId = orderRes.rows[0].id;

      await client.query(
        `INSERT INTO order_items
           (order_id, item_type, product_id, supplier_id, title_snapshot, quantity,
            unit_price_minor, unit_cost_minor, unit_commission_minor)
         VALUES ($1,'digital',$2,$3,$4,1,$5,$6,$7)`,
        [orderId, prod.id, prod.supplier_id, prod.title_ar, unitPriceMinor, unitCostMinor, unitCommMinor]
      );

      const response = {
        id: orderId,
        orderNumber,
        orderType: 'digital',
        paymentMethod: 'online_gateway',
        paymentStatus: 'unpaid',
        orderStatus: 'pending',
        totalMinor: unitPriceMinor,
        currencyCode: curr.code,
        requiresVerifiedPaymentBeforeDelivery: true,
        affiliateUserId: attr.affiliateUserId,
        createdAt: orderRes.rows[0].created_at.toISOString(),
      };

      await this.idempotency.saveResponse(client, idempotencyKey, 201, response);
      return response;
    });
  }

  async createServiceOrder(
    dto: CreateServiceOrderDto,
    idempotencyKey: string,
    optionalUserId: string | null
  ) {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header is required' });
    }
    const country = await this.geo.getCountryOrThrow(dto.countryCode);
    const curr = await this.geo.getCurrencyOrDefault(country.defaultCurrencyCode);

    return this.db.withTransaction(async (client) => {
      const idem = await this.idempotency.reserveOrReplay<Record<string, unknown>>(client, {
        key: idempotencyKey,
        scope: 'orders:create_service',
        actorId: optionalUserId,
        payload: dto,
      });
      if (idem.replay && idem.responseBody) {
        return { ...idem.responseBody, replayed: true };
      }

      const srvRes = await client.query<{
        id: string;
        supplier_id: string;
        title_ar: string;
        provider_cost_minor: string;
        selling_price_minor: string;
        affiliate_commission_minor: string;
        is_active: boolean;
        compliance_approved: boolean;
        approval_status: string;
      }>(
        `SELECT sv.*, s.approval_status
         FROM services sv
         JOIN suppliers s ON s.id = sv.supplier_id
         WHERE sv.id = $1`,
        [dto.serviceId]
      );

      const srv = srvRes.rows[0];
      if (!srv || !srv.is_active || !srv.compliance_approved || srv.approval_status !== 'approved') {
        throw new NotFoundException({
          code: 'SERVICE_NOT_AVAILABLE',
          message: 'Active compliance-approved digital service not found',
        });
      }

      const attr = await this.resolveAffiliateAttribution(client, {
        affiliateLinkCode: dto.affiliateLinkCode,
        optionalUserId,
      });

      const unitPriceMinor = Number(srv.selling_price_minor);
      const unitCostMinor = Number(srv.provider_cost_minor);
      const unitCommMinor = Number(srv.affiliate_commission_minor);
      const eligibleMarginMinor = Math.max(0, unitPriceMinor - unitCostMinor);
      const orderNumber = generateOrderNumber();

      const orderRes = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO orders
           (order_number, idempotency_key, order_type, buyer_user_id, affiliate_user_id, affiliate_link_id,
            country_code, currency_code, fx_rate_snapshot, subtotal_minor, shipping_minor, total_minor,
            eligible_margin_minor, payment_method, payment_status, order_status,
            customer_name, customer_phone, customer_email)
         VALUES ($1,$2,'service',$3,$4,$5,$6,$7,$8,$9,0,$9,$10,'online_gateway','unpaid','pending',$11,$12,$13)
         RETURNING id, created_at`,
        [
          orderNumber,
          idempotencyKey.trim(),
          attr.buyerUserId,
          attr.affiliateUserId,
          attr.affiliateLinkId,
          country.code,
          curr.code,
          curr.ratePerUsd,
          unitPriceMinor,
          eligibleMarginMinor,
          dto.customerName.trim(),
          dto.customerPhone.trim(),
          dto.customerEmail.trim(),
        ]
      );
      const orderId = orderRes.rows[0].id;

      await client.query(
        `INSERT INTO order_items
           (order_id, item_type, service_id, supplier_id, title_snapshot, quantity,
            unit_price_minor, unit_cost_minor, unit_commission_minor, service_brief)
         VALUES ($1,'service',$2,$3,$4,1,$5,$6,$7,$8::jsonb)`,
        [
          orderId,
          srv.id,
          srv.supplier_id,
          srv.title_ar,
          unitPriceMinor,
          unitCostMinor,
          unitCommMinor,
          JSON.stringify(dto.serviceBrief || {}),
        ]
      );

      const response = {
        id: orderId,
        orderNumber,
        orderType: 'service',
        paymentMethod: 'online_gateway',
        paymentStatus: 'unpaid',
        orderStatus: 'pending',
        totalMinor: unitPriceMinor,
        currencyCode: curr.code,
        affiliateUserId: attr.affiliateUserId,
        createdAt: orderRes.rows[0].created_at.toISOString(),
      };

      await this.idempotency.saveResponse(client, idempotencyKey, 201, response);
      return response;
    });
  }

  async listUserOrders(userId: string) {
    const res = await this.db.query<{
      id: string;
      order_number: string;
      order_type: string;
      country_code: string;
      currency_code: string;
      total_minor: string;
      payment_method: string;
      payment_status: string;
      order_status: string;
      customer_name: string;
      customer_city: string | null;
      hold_until: Date | null;
      delivered_at: Date | null;
      created_at: Date;
      item_title: string | null;
      item_qty: number | null;
      expected_comm_minor: string | null;
      comm_status: string | null;
      comm_amount_minor: string | null;
      carrier_name: string | null;
      tracking_number: string | null;
      shipment_status: string | null;
    }>(
      `SELECT o.id, o.order_number, o.order_type, o.country_code, o.currency_code, o.total_minor,
              o.payment_method, o.payment_status, o.order_status, o.customer_name, o.customer_city,
              o.hold_until, o.delivered_at, o.created_at,
              oi.title_snapshot AS item_title, oi.quantity AS item_qty,
              (oi.unit_commission_minor * oi.quantity) AS expected_comm_minor,
              ac.status AS comm_status, ac.amount_minor AS comm_amount_minor,
              sh.carrier_name, sh.tracking_number, sh.shipment_status
       FROM orders o
       LEFT JOIN LATERAL (SELECT * FROM order_items WHERE order_id = o.id LIMIT 1) oi ON true
       LEFT JOIN affiliate_commissions ac ON ac.order_id = o.id AND ac.user_id = $1
       LEFT JOIN LATERAL (SELECT * FROM shipments WHERE order_id = o.id ORDER BY updated_at DESC LIMIT 1) sh ON true
       WHERE o.affiliate_user_id = $1 OR o.buyer_user_id = $1
       ORDER BY o.created_at DESC
       LIMIT 100`,
      [userId]
    );

    return res.rows.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      orderType: r.order_type,
      countryCode: r.country_code.trim(),
      currencyCode: r.currency_code.trim(),
      totalMinor: Number(r.total_minor),
      paymentMethod: r.payment_method,
      paymentStatus: r.payment_status,
      orderStatus: r.order_status,
      customerName: r.customer_name,
      customerCity: r.customer_city,
      itemTitle: r.item_title,
      quantity: r.item_qty || 1,
      expectedCommissionMinor: Number(r.expected_comm_minor || 0),
      commissionStatus: r.comm_status || 'not_credited_yet',
      commissionAmountMinor: r.comm_amount_minor ? Number(r.comm_amount_minor) : 0,
      shipment: r.tracking_number
        ? {
            carrierName: r.carrier_name,
            trackingNumber: r.tracking_number,
            shipmentStatus: r.shipment_status,
          }
        : null,
      holdUntil: r.hold_until?.toISOString() || null,
      deliveredAt: r.delivered_at?.toISOString() || null,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async trackOrderPublic(orderNumber: string) {
    const clean = orderNumber.trim().toUpperCase();
    const res = await this.db.query<{
      id: string;
      order_number: string;
      order_type: string;
      country_code: string;
      currency_code: string;
      total_minor: string;
      payment_method: string;
      payment_status: string;
      order_status: string;
      customer_city: string | null;
      delivered_at: Date | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, order_number, order_type, country_code, currency_code, total_minor,
              payment_method, payment_status, order_status, customer_city, delivered_at, created_at, updated_at
       FROM orders WHERE UPPER(order_number) = $1`,
      [clean]
    );
    const o = res.rows[0];
    if (!o) {
      throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order number not found' });
    }

    const [itemsRes, shipRes] = await Promise.all([
      this.db.query<{ title_snapshot: string; quantity: number; item_type: string }>(
        `SELECT title_snapshot, quantity, item_type FROM order_items WHERE order_id = $1`,
        [o.id]
      ),
      this.db.query<{
        carrier_name: string;
        tracking_number: string;
        tracking_url: string | null;
        shipment_status: string;
        status_history: unknown[];
        shipped_at: Date | null;
        delivered_at: Date | null;
      }>(
        `SELECT carrier_name, tracking_number, tracking_url, shipment_status, status_history, shipped_at, delivered_at
         FROM shipments WHERE order_id = $1 ORDER BY updated_at DESC LIMIT 1`,
        [o.id]
      ),
    ]);

    return {
      orderNumber: o.order_number,
      orderType: o.order_type,
      countryCode: o.country_code.trim(),
      currencyCode: o.currency_code.trim(),
      totalMinor: Number(o.total_minor),
      paymentMethod: o.payment_method,
      paymentStatus: o.payment_status,
      orderStatus: o.order_status,
      destinationCity: o.customer_city,
      items: itemsRes.rows.map((i) => ({
        title: i.title_snapshot,
        quantity: i.quantity,
        itemType: i.item_type,
      })),
      shipment: shipRes.rows[0]
        ? {
            carrierName: shipRes.rows[0].carrier_name,
            trackingNumber: shipRes.rows[0].tracking_number,
            trackingUrl: shipRes.rows[0].tracking_url,
            shipmentStatus: shipRes.rows[0].shipment_status,
            statusHistory: shipRes.rows[0].status_history || [],
            shippedAt: shipRes.rows[0].shipped_at?.toISOString() || null,
            deliveredAt: shipRes.rows[0].delivered_at?.toISOString() || null,
          }
        : null,
      deliveredAt: o.delivered_at?.toISOString() || null,
      createdAt: o.created_at.toISOString(),
      updatedAt: o.updated_at.toISOString(),
    };
  }

  async listAdminOrders(status?: string, orderType?: string) {
    const params: unknown[] = [];
    const filters: string[] = [];
    if (status && status !== 'all') {
      params.push(status);
      filters.push(`o.order_status = $${params.length}`);
    }
    if (orderType && orderType !== 'all') {
      params.push(orderType);
      filters.push(`o.order_type = $${params.length}`);
    }
    const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';

    const res = await this.db.query<{
      id: string;
      order_number: string;
      order_type: string;
      country_code: string;
      currency_code: string;
      total_minor: string;
      eligible_margin_minor: string;
      payment_method: string;
      payment_status: string;
      payment_reference: string | null;
      order_status: string;
      customer_name: string;
      customer_phone: string;
      customer_email: string | null;
      customer_city: string | null;
      affiliate_user_id: string | null;
      affiliate_email: string | null;
      item_title: string | null;
      item_qty: number | null;
      comm_status: string | null;
      comm_amount_minor: string | null;
      carrier_name: string | null;
      tracking_number: string | null;
      shipment_status: string | null;
      created_at: Date;
    }>(
      `SELECT o.*, u.email AS affiliate_email,
              oi.title_snapshot AS item_title, oi.quantity AS item_qty,
              ac.status AS comm_status, ac.amount_minor AS comm_amount_minor,
              sh.carrier_name, sh.tracking_number, sh.shipment_status
       FROM orders o
       LEFT JOIN users u ON u.id = o.affiliate_user_id
       LEFT JOIN LATERAL (SELECT * FROM order_items WHERE order_id = o.id LIMIT 1) oi ON true
       LEFT JOIN affiliate_commissions ac ON ac.order_id = o.id AND ac.user_id = o.affiliate_user_id
       LEFT JOIN LATERAL (SELECT * FROM shipments WHERE order_id = o.id ORDER BY updated_at DESC LIMIT 1) sh ON true
       ${where}
       ORDER BY o.created_at DESC
       LIMIT 100`,
      params
    );

    return res.rows.map((r) => ({
      id: r.id,
      orderNumber: r.order_number,
      orderType: r.order_type,
      countryCode: r.country_code.trim(),
      currencyCode: r.currency_code.trim(),
      totalMinor: Number(r.total_minor),
      eligibleMarginMinor: Number(r.eligible_margin_minor),
      paymentMethod: r.payment_method,
      paymentStatus: r.payment_status,
      paymentReference: r.payment_reference,
      orderStatus: r.order_status,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      customerEmail: r.customer_email,
      customerCity: r.customer_city,
      affiliateUserId: r.affiliate_user_id,
      affiliateEmail: r.affiliate_email,
      itemTitle: r.item_title,
      quantity: r.item_qty || 1,
      commissionStatus: r.comm_status || 'none',
      commissionAmountMinor: r.comm_amount_minor ? Number(r.comm_amount_minor) : 0,
      shipment: r.tracking_number
        ? { carrierName: r.carrier_name, trackingNumber: r.tracking_number, shipmentStatus: r.shipment_status }
        : null,
      createdAt: r.created_at.toISOString(),
    }));
  }

  /**
   * Confirms verified payment for a Digital Product or Digital Service order.
   * For Digital Products: immediately issues tokenized entitlement + posts Pending commissions (held for refund window).
   * For Digital Services: marks payment='paid', order='processing' (commission posts upon service completion).
   */
  async confirmOnlinePayment(orderId: string, dto: ConfirmPaymentDto, req: AuthenticatedAdminRequest) {
    const result = await this.db.withTransaction(async (client) => {
      const oRes = await client.query<{
        id: string;
        order_number: string;
        order_type: string;
        payment_status: string;
        order_status: string;
        customer_email: string | null;
      }>(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [orderId]);
      const order = oRes.rows[0];
      if (!order) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
      }
      if (order.order_type === 'physical') {
        throw new BadRequestException({
          code: 'INVALID_FOR_COD_ORDER',
          message: 'Physical COD orders are confirmed via delivery transition, not online payment confirmation',
        });
      }
      if (order.payment_status !== 'unpaid') {
        throw new ConflictException({
          code: 'PAYMENT_ALREADY_PROCESSED',
          message: `Order payment status is already ${order.payment_status}`,
        });
      }

      const settings = await this.commissions.getSettings(client);
      const entitlements: Array<{
        orderItemId: string;
        downloadToken: string;
        downloadPath: string;
        maxDownloads: number;
      }> = [];

      if (order.order_type === 'digital') {
        const items = await client.query<{
          id: string;
          product_id: string;
          refund_window_days: number;
          max_downloads: number | null;
        }>(
          `SELECT oi.id, oi.product_id, p.refund_window_days, dp.max_downloads
           FROM order_items oi
           JOIN products p ON p.id = oi.product_id
           LEFT JOIN digital_products dp ON dp.product_id = oi.product_id
           WHERE oi.order_id = $1`,
          [order.id]
        );
        const refundDays = items.rows[0]?.refund_window_days ?? settings.digitalRefundWindowDays;

        await client.query(
          `UPDATE orders
           SET payment_status = 'paid',
               payment_reference = $2,
               order_status = 'completed',
               delivered_at = now(),
               hold_until = now() + ($3 || ' days')::interval,
               updated_at = now()
           WHERE id = $1`,
          [order.id, dto.paymentReference.trim(), String(refundDays)]
        );

        for (const item of items.rows) {
          const rawToken = this.cryptoService.randomTokenHex(32);
          const tokenHash = this.cryptoService.sha256Hex(rawToken);
          const maxDl = item.max_downloads ?? 5;
          await client.query(
            `INSERT INTO digital_entitlements
               (order_item_id, customer_email, access_token_hash, max_downloads, expires_at)
             VALUES ($1, $2, $3, $4, now() + interval '30 days')`,
            [item.id, order.customer_email || 'customer@qashflow.local', tokenHash, maxDl]
          );
          await client.query(`UPDATE order_items SET fulfillment_status = 'delivered' WHERE id = $1`, [item.id]);
          entitlements.push({
            orderItemId: item.id,
            downloadToken: rawToken,
            downloadPath: `/api/v1/entitlements/${rawToken}/download`,
            maxDownloads: maxDl,
          });
        }

        const commResult = await this.commissions.postSaleCommissions(client, order.id);
        return {
          orderId: order.id,
          orderNumber: order.order_number,
          paymentStatus: 'paid',
          orderStatus: 'completed',
          entitlements,
          commissions: commResult,
        };
      }

      // Service order: paid -> processing
      await client.query(
        `UPDATE orders
         SET payment_status = 'paid',
             payment_reference = $2,
             order_status = 'processing',
             updated_at = now()
         WHERE id = $1`,
        [order.id, dto.paymentReference.trim()]
      );
      await client.query(`UPDATE order_items SET fulfillment_status = 'in_progress' WHERE order_id = $1`, [order.id]);

      return {
        orderId: order.id,
        orderNumber: order.order_number,
        paymentStatus: 'paid',
        orderStatus: 'processing',
        entitlements: [],
        commissions: { posted: false, reason: 'AWAITING_SERVICE_COMPLETION', sellerCommissionMinor: 0, referralCommissions: [] },
      };
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'order.payment_confirmed',
      resourceType: 'orders',
      resourceId: orderId,
      afterState: {
        paymentReference: dto.paymentReference,
        orderStatus: result.orderStatus,
        entitlementsIssued: result.entitlements.length,
      },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    return result;
  }

  async attachShipment(orderId: string, dto: CreateShipmentDto, req: AuthenticatedAdminRequest) {
    const res = await this.db.withTransaction(async (client) => {
      const oRes = await client.query<{ id: string; order_type: string; order_status: string }>(
        `SELECT id, order_type, order_status FROM orders WHERE id = $1 FOR UPDATE`,
        [orderId]
      );
      const order = oRes.rows[0];
      if (!order || order.order_type !== 'physical') {
        throw new NotFoundException({ code: 'PHYSICAL_ORDER_NOT_FOUND', message: 'Physical order not found' });
      }
      if (['cancelled', 'returned', 'refunded', 'delivered'].includes(order.order_status)) {
        throw new BadRequestException({
          code: 'INVALID_ORDER_STATE_FOR_SHIPMENT',
          message: `Cannot attach shipment to order in state ${order.order_status}`,
        });
      }

      const shipStatus = dto.shipmentStatus || 'in_transit';
      const history = [{ status: shipStatus, at: new Date().toISOString(), carrier: dto.carrierName.trim() }];
      const shRes = await client.query<{ id: string }>(
        `INSERT INTO shipments
           (order_id, carrier_name, tracking_number, tracking_url, shipment_status, status_history, shipped_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,now())
         RETURNING id`,
        [
          order.id,
          dto.carrierName.trim(),
          dto.trackingNumber.trim(),
          dto.trackingUrl?.trim() || null,
          shipStatus,
          JSON.stringify(history),
        ]
      );
      await client.query(`UPDATE orders SET order_status = 'shipped', updated_at = now() WHERE id = $1`, [order.id]);
      await client.query(`UPDATE order_items SET fulfillment_status = 'shipped' WHERE order_id = $1`, [order.id]);
      return {
        shipmentId: shRes.rows[0].id,
        orderId: order.id,
        carrierName: dto.carrierName.trim(),
        trackingNumber: dto.trackingNumber.trim(),
        shipmentStatus: shipStatus,
        orderStatus: 'shipped',
      };
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'order.shipment_created',
      resourceType: 'shipments',
      resourceId: res.shipmentId,
      afterState: res,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return res;
  }

  async updateOrderStatus(orderId: string, dto: UpdateOrderStatusDto, req: AuthenticatedAdminRequest) {
    const outcome = await this.db.withTransaction(async (client) => {
      const oRes = await client.query<{
        id: string;
        order_number: string;
        order_type: string;
        payment_status: string;
        order_status: string;
        total_minor: string;
      }>(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [orderId]);
      const order = oRes.rows[0];
      if (!order) {
        throw new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' });
      }
      if (order.order_status === dto.status) {
        return { orderId: order.id, orderNumber: order.order_number, orderStatus: order.order_status, unchanged: true };
      }

      const terminalNegative = ['cancelled', 'returned', 'refunded'];
      if (terminalNegative.includes(order.order_status)) {
        throw new BadRequestException({
          code: 'ORDER_ALREADY_TERMINATED',
          message: `Cannot transition order from terminal status ${order.order_status}`,
        });
      }

      // Once delivered/completed an order can only move to a negative terminal state (return/refund),
      // never back into the fulfilment pipeline.
      const fulfilled = ['delivered', 'completed'];
      if (fulfilled.includes(order.order_status) && !terminalNegative.includes(dto.status) && dto.status !== 'completed') {
        throw new BadRequestException({
          code: 'INVALID_ORDER_TRANSITION',
          message: `Cannot move order from ${order.order_status} back to ${dto.status}`,
        });
      }

      const settings = await this.commissions.getSettings(client);
      let commissionResult: unknown = null;

      if (dto.status === 'delivered') {
        if (order.order_type !== 'physical') {
          throw new BadRequestException({ code: 'USE_COMPLETED_FOR_DIGITAL_SERVICE', message: 'Use completed for non-physical orders' });
        }
        await client.query(
          `UPDATE orders
           SET order_status = 'delivered',
               payment_status = 'paid',
               delivered_at = now(),
               hold_until = now() + ($2 || ' hours')::interval,
               updated_at = now()
           WHERE id = $1`,
          [order.id, String(settings.codClearingHours)]
        );
        await client.query(
          `UPDATE shipments
           SET shipment_status = 'delivered',
               cod_collected_minor = $2,
               delivered_at = now(),
               status_history = status_history || $3::jsonb,
               updated_at = now()
           WHERE order_id = $1`,
          [order.id, order.total_minor, JSON.stringify([{ status: 'delivered', at: new Date().toISOString() }])]
        );
        await client.query(`UPDATE order_items SET fulfillment_status = 'delivered' WHERE order_id = $1`, [order.id]);
        commissionResult = await this.commissions.postSaleCommissions(client, order.id);
      } else if (dto.status === 'completed') {
        if (order.payment_status !== 'paid') {
          throw new BadRequestException({
            code: 'PAYMENT_REQUIRED_BEFORE_COMPLETION',
            message: 'Verified payment is required before marking order as completed',
          });
        }
        await client.query(
          `UPDATE orders
           SET order_status = 'completed',
               delivered_at = COALESCE(delivered_at, now()),
               hold_until = COALESCE(hold_until, now() + ($2 || ' hours')::interval),
               updated_at = now()
           WHERE id = $1`,
          [order.id, String(settings.codClearingHours)]
        );
        await client.query(`UPDATE order_items SET fulfillment_status = 'completed' WHERE order_id = $1`, [order.id]);
        commissionResult = await this.commissions.postSaleCommissions(client, order.id);
      } else if (terminalNegative.includes(dto.status)) {
        // Restore physical stock once
        if (order.order_type === 'physical') {
          const items = await client.query<{ product_id: string | null; quantity: number }>(
            `SELECT product_id, quantity FROM order_items WHERE order_id = $1 AND product_id IS NOT NULL`,
            [order.id]
          );
          for (const item of items.rows) {
            if (item.product_id) {
              await client.query(
                `UPDATE products SET stock_quantity = stock_quantity + $2, updated_at = now() WHERE id = $1`,
                [item.product_id, item.quantity]
              );
            }
          }
          if (dto.status === 'returned') {
            await client.query(
              `UPDATE shipments
               SET shipment_status = 'returned',
                   status_history = status_history || $2::jsonb,
                   updated_at = now()
               WHERE order_id = $1`,
              [order.id, JSON.stringify([{ status: 'returned', at: new Date().toISOString() }])]
            );
          }
        }

        // Revoke any digital entitlements immediately upon refund/cancellation
        await client.query(
          `UPDATE digital_entitlements
           SET revoked_at = now()
           WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = $1)
             AND revoked_at IS NULL`,
          [order.id]
        );

        const nextPaymentStatus = order.payment_status === 'paid' ? 'refunded' : order.payment_status;
        await client.query(
          `UPDATE orders SET order_status = $2, payment_status = $3, updated_at = now() WHERE id = $1`,
          [order.id, dto.status, nextPaymentStatus]
        );
        await client.query(`UPDATE order_items SET fulfillment_status = $2 WHERE order_id = $1`, [order.id, dto.status]);

        // Atomically reverse any Pending seller + L1/L2/L3 commissions
        commissionResult = await this.commissions.reverseOrderCommissions(
          client,
          order.id,
          dto.reason || dto.status
        );
      } else {
        // confirmed / processing / shipped
        await client.query(`UPDATE orders SET order_status = $2, updated_at = now() WHERE id = $1`, [order.id, dto.status]);
      }

      return {
        orderId: order.id,
        orderNumber: order.order_number,
        previousStatus: order.order_status,
        orderStatus: dto.status,
        affiliateUserId: (order as unknown as { affiliate_user_id?: string | null }).affiliate_user_id || null,
        orderType: order.order_type,
        commissions: commissionResult,
      };
    });

    if (dto.status === 'returned' && outcome.orderType === 'physical' && outcome.affiliateUserId) {
      await this.fraud.evaluateMarketerReturnRate(outcome.affiliateUserId, orderId).catch(() => {});
    }

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'order.status_updated',
      resourceType: 'orders',
      resourceId: orderId,
      beforeState: { status: outcome.previousStatus },
      afterState: { status: dto.status, reason: dto.reason, commissions: outcome.commissions },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    return outcome;
  }

  /**
   * Streams a private digital asset strictly after verifying entitlement token,
   * revocation state, expiry, and download quota inside a locked transaction.
   */
  async downloadDigitalAsset(rawToken: string): Promise<{
    buffer: Buffer;
    fileName: string;
    sha256: string;
    downloadsRemaining: number;
  }> {
    const tokenHash = this.cryptoService.sha256Hex(rawToken.trim());

    const ent = await this.db.withTransaction(async (client) => {
      const res = await client.query<{
        id: string;
        download_count: number;
        max_downloads: number;
        revoked_at: Date | null;
        expires_at: Date | null;
        s3_object_key: string | null;
        file_sha256: string | null;
        slug: string;
      }>(
        `SELECT e.id, e.download_count, e.max_downloads, e.revoked_at, e.expires_at,
                dp.s3_object_key, dp.file_sha256, p.slug
         FROM digital_entitlements e
         JOIN order_items oi ON oi.id = e.order_item_id
         JOIN products p ON p.id = oi.product_id
         JOIN digital_products dp ON dp.product_id = p.id
         WHERE e.access_token_hash = $1
         FOR UPDATE OF e`,
        [tokenHash]
      );
      const row = res.rows[0];
      if (!row) {
        throw new NotFoundException({ code: 'ENTITLEMENT_NOT_FOUND', message: 'Invalid download token' });
      }
      if (row.revoked_at) {
        throw new ForbiddenException({
          code: 'ENTITLEMENT_REVOKED',
          message: 'Download access was revoked due to refund or cancellation',
        });
      }
      if (row.expires_at && row.expires_at.getTime() < Date.now()) {
        throw new ForbiddenException({ code: 'ENTITLEMENT_EXPIRED', message: 'Download link has expired' });
      }
      if (row.download_count >= row.max_downloads) {
        throw new GoneException({
          code: 'DOWNLOAD_LIMIT_EXCEEDED',
          message: `Maximum download quota (${row.max_downloads}) reached`,
        });
      }
      if (!row.s3_object_key) {
        throw new NotFoundException({ code: 'DIGITAL_ASSET_MISSING', message: 'No downloadable file attached' });
      }

      await client.query(`UPDATE digital_entitlements SET download_count = download_count + 1 WHERE id = $1`, [row.id]);
      return {
        objectKey: row.s3_object_key,
        expectedSha256: row.file_sha256?.trim() || null,
        slug: row.slug,
        downloadsRemaining: row.max_downloads - (row.download_count + 1),
      };
    });

    const buffer = this.storage.readPrivateObject(ent.objectKey);
    const actualSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    if (ent.expectedSha256 && actualSha256 !== ent.expectedSha256) {
      throw new ConflictException({ code: 'ASSET_INTEGRITY_MISMATCH', message: 'Stored digital file failed integrity check' });
    }
    const baseName = ent.objectKey.split('/').pop() || `${ent.slug}.bin`;
    return {
      buffer,
      fileName: baseName,
      sha256: actualSha256,
      downloadsRemaining: ent.downloadsRemaining,
    };
  }
}

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('physical')
  createPhysical(
    @Body() dto: CreatePhysicalOrderDto,
    @Headers('idempotency-key') idempotencyKey: string,
    @Req() req: Request
  ) {
    return this.orders.createPhysicalOrder(dto, idempotencyKey || '', tryExtractOptionalUserId(req));
  }

  @Post('digital/checkout')
  createDigital(
    @Body() dto: CreateDigitalOrderDto,
    @Headers('idempotency-key') idempotencyKey: string,
    @Req() req: Request
  ) {
    return this.orders.createDigitalOrder(dto, idempotencyKey || '', tryExtractOptionalUserId(req));
  }

  @Post('services/checkout')
  createService(
    @Body() dto: CreateServiceOrderDto,
    @Headers('idempotency-key') idempotencyKey: string,
    @Req() req: Request
  ) {
    return this.orders.createServiceOrder(dto, idempotencyKey || '', tryExtractOptionalUserId(req));
  }

  @Get('track/:orderNumber')
  trackPublic(@Param('orderNumber') orderNumber: string) {
    return this.orders.trackOrderPublic(orderNumber);
  }

  @Get()
  @UseGuards(UserAuthGuard)
  listMine(@Req() req: AuthenticatedUserRequest) {
    return this.orders.listUserOrders(req.authUser.userId);
  }
}

@Controller('entitlements')
export class EntitlementsController {
  constructor(private readonly orders: OrdersService) {}

  @Get(':token/download')
  async download(@Param('token') token: string, @Res() res: Response) {
    const file = await this.orders.downloadDigitalAsset(token);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Content-SHA256', file.sha256);
    res.setHeader('X-Downloads-Remaining', String(file.downloadsRemaining));
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).send(file.buffer);
  }
}

@Controller('admin')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminOrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly commissions: CommissionEngineService
  ) {}

  @Get('orders')
  @RequirePermissions(ADMIN_PERMISSIONS.ORDERS_READ)
  listOrders(@Query('status') status?: string, @Query('type') type?: string) {
    return this.orders.listAdminOrders(status, type);
  }

  @Post('orders/:id/confirm-payment')
  @RequirePermissions(ADMIN_PERMISSIONS.ORDERS_WRITE)
  confirmPayment(
    @Param('id') id: string,
    @Body() dto: ConfirmPaymentDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.orders.confirmOnlinePayment(id, dto, req);
  }

  @Post('orders/:id/shipment')
  @RequirePermissions(ADMIN_PERMISSIONS.ORDERS_WRITE)
  attachShipment(
    @Param('id') id: string,
    @Body() dto: CreateShipmentDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.orders.attachShipment(id, dto, req);
  }

  @Patch('orders/:id/status')
  @RequirePermissions(ADMIN_PERMISSIONS.ORDERS_WRITE)
  updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateOrderStatusDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.orders.updateOrderStatus(id, dto, req);
  }

  @Post('commissions/clear/:orderId')
  @RequirePermissions(ADMIN_PERMISSIONS.COMMISSIONS_WRITE)
  clearOrder(@Param('orderId') orderId: string, @Req() req: AuthenticatedAdminRequest) {
    return this.commissions.clearOrderCommissions(orderId, req.authAdmin.adminId, {
      forceNow: true,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('commissions/clear-due')
  @RequirePermissions(ADMIN_PERMISSIONS.COMMISSIONS_WRITE)
  clearDue(@Req() req: AuthenticatedAdminRequest) {
    return this.commissions.clearAllDueCommissions(req.authAdmin.adminId, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}

@Module({
  imports: [GeoModule, LedgerModule, AdminModule],
  controllers: [OrdersController, EntitlementsController, AdminOrdersController],
  providers: [CommissionEngineService, OrdersService],
  exports: [CommissionEngineService, OrdersService],
})
export class OrdersModule {}
