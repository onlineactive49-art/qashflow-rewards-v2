import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Global,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { ADMIN_PERMISSIONS } from '@qashflow/shared';
import { CryptoService } from '../../common/crypto/crypto.module';
import { DatabaseService } from '../../common/db/database.module';
import { RedisService } from '../../common/redis/redis.module';
import { AdminModule, AuditLogService } from '../admin/admin.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  type AuthenticatedAdminRequest,
} from '../auth/auth.guards';

class ResolveFraudFlagDto {
  @IsIn(['investigating', 'confirmed_fraud', 'false_positive'])
  resolutionStatus!: 'investigating' | 'confirmed_fraud' | 'false_positive';

  @IsOptional()
  @IsIn(['none', 'suspend', 'ban', 'reset_risk'])
  actionOnUser?: 'none' | 'suspend' | 'ban' | 'reset_risk';

  @IsOptional()
  @IsString()
  @Length(2, 300)
  note?: string;
}

function normalizeIp(raw?: string): string {
  if (!raw) return '';
  const first = raw.split(',')[0].trim();
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

/**
 * Multi-Signal Anti-Fraud & Risk Scoring Engine:
 * - Never condemns an account on IP address alone (respects MENA shared carrier NAT / household Wi-Fi).
 * - Minimizes PII: hashes device & network signals with SHA-256 before persistence or caching.
 * - Detects Multi-Account clusters (Device + IP combined), Same-Device Referral Rings,
 *   Fake COD Order Velocity, and High COD Return Rate Abuse.
 */
@Injectable()
export class FraudEngineService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly cryptoService: CryptoService,
    private readonly audit: AuditLogService
  ) {}

  private hashSignal(kind: string, value: string): string {
    return this.cryptoService.sha256Hex(`qf_risk:${kind}:${value.trim().toLowerCase()}`).slice(0, 32);
  }

  /**
   * Evaluates registration signals asynchronously/safely right after account creation.
   * Never blocks normal registration for single-signal IP overlap.
   */
  async evaluateRegistrationSignals(params: {
    userId: string;
    sponsorId?: string | null;
    ip?: string;
    userAgent?: string;
    deviceSignal?: string;
  }): Promise<{ flagsCreated: string[] }> {
    const flagsCreated: string[] = [];
    const cleanIp = normalizeIp(params.ip);
    const cleanDevice = (params.deviceSignal || '').trim();

    const ipHash = cleanIp ? this.hashSignal('ip', cleanIp) : null;
    const deviceHash = cleanDevice ? this.hashSignal('dev', cleanDevice) : null;

    let deviceUsers: string[] = [];
    let ipUsers: string[] = [];

    if (deviceHash) {
      const key = `fraud:dev:${deviceHash}`;
      const existing = (await this.redis.getJson<string[]>(key)) || [];
      deviceUsers = Array.from(new Set([...existing, params.userId]));
      await this.redis.setJson(key, deviceUsers.slice(-25), 30 * 24 * 3600);
    }

    if (ipHash) {
      const key = `fraud:ip:${ipHash}`;
      const existing = (await this.redis.getJson<string[]>(key)) || [];
      ipUsers = Array.from(new Set([...existing, params.userId]));
      await this.redis.setJson(key, ipUsers.slice(-25), 24 * 3600);
    }

    // Rule 1: Multi-Account Detection — requires BOTH hashed device overlap AND IP overlap (or >=3 same-device accounts)
    // Explicitly NEVER triggers on IP overlap alone!
    const deviceOverlapCount = deviceUsers.filter((id) => id !== params.userId).length;
    const ipOverlapCount = ipUsers.filter((id) => id !== params.userId).length;

    if (deviceHash && ((deviceOverlapCount >= 1 && ipOverlapCount >= 1) || deviceOverlapCount >= 2)) {
      await this.createFlag({
        userId: params.userId,
        entityType: 'user',
        entityId: params.userId,
        ruleCode: 'MULTI_ACCOUNT_DEVICE_AND_IP',
        severity: 'high',
        scoreDelta: 35,
        signals: {
          deviceHashPrefix: deviceHash.slice(0, 12),
          deviceSharedAccounts: deviceUsers.length,
          ipSharedAccounts: ipUsers.length,
          multiSignalConfirmed: true,
        },
      });
      flagsCreated.push('MULTI_ACCOUNT_DEVICE_AND_IP');
    }

    // Rule 2: Same-Device Referral Ring Detection (Sponsor & New Recruit share identical hashed device signal)
    if (params.sponsorId && deviceHash && deviceUsers.includes(params.sponsorId)) {
      await this.createFlag({
        userId: params.sponsorId,
        entityType: 'user',
        entityId: params.userId,
        ruleCode: 'REFERRAL_RING_SAME_DEVICE',
        severity: 'high',
        scoreDelta: 40,
        signals: {
          sponsorId: params.sponsorId,
          descendantId: params.userId,
          deviceHashPrefix: deviceHash.slice(0, 12),
        },
      });
      await this.createFlag({
        userId: params.userId,
        entityType: 'user',
        entityId: params.userId,
        ruleCode: 'REFERRAL_RING_SAME_DEVICE',
        severity: 'high',
        scoreDelta: 40,
        signals: {
          sponsorId: params.sponsorId,
          deviceHashPrefix: deviceHash.slice(0, 12),
        },
      });
      flagsCreated.push('REFERRAL_RING_SAME_DEVICE');
    }

    // Rule 3: Sponsor Velocity Spike (>= 10 recruits within 1 hour)
    if (params.sponsorId) {
      const velKey = `fraud:ref_vel:${params.sponsorId}`;
      const count = await this.redis.incrWithTtl(velKey, 3600);
      if (count === 10) {
        await this.createFlag({
          userId: params.sponsorId,
          entityType: 'user',
          entityId: params.sponsorId,
          ruleCode: 'REFERRAL_VELOCITY_SPIKE',
          severity: 'medium',
          scoreDelta: 20,
          signals: { recruitsInLastHour: count },
        });
        flagsCreated.push('REFERRAL_VELOCITY_SPIKE');
      }
    }

    return { flagsCreated };
  }

  /**
   * Evaluates Fake COD Order velocity right after physical COD order creation.
   */
  async evaluateCodOrderCreation(params: {
    orderId: string;
    affiliateUserId: string | null;
    customerPhone: string;
    countryCode: string;
  }): Promise<{ flagsCreated: string[] }> {
    const flagsCreated: string[] = [];
    const cleanPhone = params.customerPhone.replace(/\s+/g, '');

    // Rule 4: Same phone placing >= 3 pending COD orders within 24 hours
    const velRes = await this.db.query<{ cnt: string }>(
      `SELECT COUNT(*) AS cnt
       FROM orders
       WHERE order_type = 'physical'
         AND REPLACE(customer_phone, ' ', '') = $1
         AND order_status IN ('pending','confirmed')
         AND created_at >= now() - interval '24 hours'`,
      [cleanPhone]
    );
    const pendingByPhone = Number(velRes.rows[0]?.cnt || 0);
    if (pendingByPhone >= 3) {
      await this.createFlag({
        userId: params.affiliateUserId,
        entityType: 'order',
        entityId: params.orderId,
        ruleCode: 'FAKE_COD_ORDER_VELOCITY',
        severity: 'medium',
        scoreDelta: 25,
        signals: {
          phoneHashPrefix: this.hashSignal('phone', cleanPhone).slice(0, 12),
          pendingOrders24h: pendingByPhone,
          countryCode: params.countryCode,
        },
      });
      await this.db.query(
        `UPDATE orders SET risk_score = LEAST(100, risk_score + 25), updated_at = now() WHERE id = $1`,
        [params.orderId]
      );
      flagsCreated.push('FAKE_COD_ORDER_VELOCITY');
    }

    return { flagsCreated };
  }

  /**
   * Evaluates a marketer's COD return ratio after an order is marked returned.
   * Triggers HIGH_COD_RETURN_RATE when >= 4 finalized COD orders have > 60% returns.
   */
  async evaluateMarketerReturnRate(affiliateUserId: string, triggerOrderId: string): Promise<boolean> {
    const stats = await this.db.query<{ total: string; returned: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE order_status IN ('delivered','returned')) AS total,
         COUNT(*) FILTER (WHERE order_status = 'returned') AS returned
       FROM orders
       WHERE affiliate_user_id = $1 AND order_type = 'physical'`,
      [affiliateUserId]
    );
    const total = Number(stats.rows[0]?.total || 0);
    const returned = Number(stats.rows[0]?.returned || 0);
    if (total >= 4 && returned / total > 0.6) {
      // Avoid spamming duplicate open HIGH_COD_RETURN_RATE flags
      const open = await this.db.query<{ id: string }>(
        `SELECT id FROM fraud_flags
         WHERE user_id = $1 AND rule_code = 'HIGH_COD_RETURN_RATE' AND resolution_status = 'open'
         LIMIT 1`,
        [affiliateUserId]
      );
      if (!open.rowCount) {
        await this.createFlag({
          userId: affiliateUserId,
          entityType: 'order',
          entityId: triggerOrderId,
          ruleCode: 'HIGH_COD_RETURN_RATE',
          severity: 'high',
          scoreDelta: 30,
          signals: {
            finalizedCodOrders: total,
            returnedCodOrders: returned,
            returnRatePct: Number(((returned / total) * 100).toFixed(1)),
          },
        });
        return true;
      }
    }
    return false;
  }

  /**
   * Pre-withdrawal risk assessment (consumed by Phase 5 Payout Engine & Risk Admins).
   */
  async assessWithdrawalRisk(
    userId: string,
    amountMinor: number
  ): Promise<{
    riskScore: number;
    openHighFlags: number;
    decision: 'auto_eligible' | 'risk_review_required' | 'blocked';
    reasons: string[];
  }> {
    const [uRes, flagsRes] = await Promise.all([
      this.db.query<{ risk_score: number; status: string; created_at: Date }>(
        `SELECT risk_score, status, created_at FROM users WHERE id = $1`,
        [userId]
      ),
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM fraud_flags
         WHERE user_id = $1 AND resolution_status IN ('open','investigating') AND severity IN ('high','critical')`,
        [userId]
      ),
    ]);
    const user = uRes.rows[0];
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' });

    const riskScore = Number(user.risk_score);
    const openHighFlags = Number(flagsRes.rows[0]?.cnt || 0);
    const reasons: string[] = [];

    if (user.status !== 'active') reasons.push(`account_status:${user.status}`);
    if (openHighFlags > 0) reasons.push(`open_high_fraud_flags:${openHighFlags}`);
    if (riskScore >= 75) reasons.push(`critical_risk_score:${riskScore}`);
    else if (riskScore >= 40) reasons.push(`elevated_risk_score:${riskScore}`);
    if (amountMinor >= 25000) reasons.push('high_value_payout_threshold');

    let decision: 'auto_eligible' | 'risk_review_required' | 'blocked' = 'auto_eligible';
    if (user.status !== 'active' || riskScore >= 85) {
      decision = 'blocked';
    } else if (openHighFlags > 0 || riskScore >= 40 || amountMinor >= 25000) {
      decision = 'risk_review_required';
    }

    return { riskScore, openHighFlags, decision, reasons };
  }

  async createFlag(params: {
    userId?: string | null;
    entityType: string;
    entityId: string;
    ruleCode: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    scoreDelta: number;
    signals: Record<string, unknown>;
  }): Promise<string> {
    const res = await this.db.query<{ id: string }>(
      `INSERT INTO fraud_flags (user_id, entity_type, entity_id, rule_code, severity, score_delta, signals)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       RETURNING id`,
      [
        params.userId || null,
        params.entityType,
        params.entityId,
        params.ruleCode,
        params.severity,
        params.scoreDelta,
        JSON.stringify(params.signals),
      ]
    );
    if (params.userId && params.scoreDelta > 0) {
      await this.db.query(
        `UPDATE users SET risk_score = LEAST(100, risk_score + $2), updated_at = now() WHERE id = $1`,
        [params.userId, params.scoreDelta]
      );
    }
    return res.rows[0].id;
  }

  async listFlagsAdmin(status?: string, severity?: string) {
    const params: unknown[] = [];
    const filters: string[] = [];
    if (status && status !== 'all') {
      params.push(status);
      filters.push(`f.resolution_status = $${params.length}`);
    }
    if (severity && severity !== 'all') {
      params.push(severity);
      filters.push(`f.severity = $${params.length}`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const res = await this.db.query<{
      id: string;
      user_id: string | null;
      user_email: string | null;
      full_name: string | null;
      user_status: string | null;
      user_risk_score: number | null;
      entity_type: string;
      entity_id: string;
      rule_code: string;
      severity: string;
      score_delta: number;
      signals: Record<string, unknown>;
      resolution_status: string;
      created_at: Date;
      resolved_at: Date | null;
    }>(
      `SELECT f.*, u.email AS user_email, p.full_name, u.status AS user_status, u.risk_score AS user_risk_score
       FROM fraud_flags f
       LEFT JOIN users u ON u.id = f.user_id
       LEFT JOIN user_profiles p ON p.user_id = f.user_id
       ${where}
       ORDER BY CASE WHEN f.resolution_status = 'open' THEN 0 ELSE 1 END, f.created_at DESC
       LIMIT 100`,
      params
    );

    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      userEmail: r.user_email,
      fullName: r.full_name,
      userStatus: r.user_status,
      userRiskScore: r.user_risk_score !== null ? Number(r.user_risk_score) : null,
      entityType: r.entity_type,
      entityId: r.entity_id,
      ruleCode: r.rule_code,
      severity: r.severity,
      scoreDelta: Number(r.score_delta),
      signals: r.signals || {},
      resolutionStatus: r.resolution_status,
      createdAt: r.created_at.toISOString(),
      resolvedAt: r.resolved_at?.toISOString() || null,
    }));
  }

  async getFraudSummaryAdmin() {
    const [counts, highRiskUsers] = await Promise.all([
      this.db.query<{
        open_count: string;
        high_open_count: string;
        confirmed_count: string;
        false_positive_count: string;
      }>(`
        SELECT
          COUNT(*) FILTER (WHERE resolution_status = 'open') AS open_count,
          COUNT(*) FILTER (WHERE resolution_status = 'open' AND severity IN ('high','critical')) AS high_open_count,
          COUNT(*) FILTER (WHERE resolution_status = 'confirmed_fraud') AS confirmed_count,
          COUNT(*) FILTER (WHERE resolution_status = 'false_positive') AS false_positive_count
        FROM fraud_flags
      `),
      this.db.query<{ id: string; email: string; full_name: string; risk_score: number; status: string }>(
        `SELECT u.id, u.email, p.full_name, u.risk_score, u.status
         FROM users u JOIN user_profiles p ON p.user_id = u.id
         WHERE u.risk_score >= 40
         ORDER BY u.risk_score DESC
         LIMIT 20`
      ),
    ]);
    const c = counts.rows[0];
    return {
      openFlags: Number(c?.open_count || 0),
      highSeverityOpenFlags: Number(c?.high_open_count || 0),
      confirmedFraudCount: Number(c?.confirmed_count || 0),
      falsePositiveCount: Number(c?.false_positive_count || 0),
      highRiskUsers: highRiskUsers.rows.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.full_name,
        riskScore: Number(u.risk_score),
        status: u.status,
      })),
    };
  }

  async resolveFlag(flagId: string, dto: ResolveFraudFlagDto, req: AuthenticatedAdminRequest) {
    const result = await this.db.withTransaction(async (client) => {
      const fRes = await client.query<{
        id: string;
        user_id: string | null;
        score_delta: number;
        resolution_status: string;
        rule_code: string;
      }>(`SELECT id, user_id, score_delta, resolution_status, rule_code FROM fraud_flags WHERE id = $1 FOR UPDATE`, [
        flagId,
      ]);
      const flag = fRes.rows[0];
      if (!flag) throw new NotFoundException({ code: 'FRAUD_FLAG_NOT_FOUND', message: 'Fraud flag not found' });

      const isResolved = dto.resolutionStatus === 'confirmed_fraud' || dto.resolutionStatus === 'false_positive';
      await client.query(
        `UPDATE fraud_flags
         SET resolution_status = $2,
             resolved_by_admin_id = $3,
             resolved_at = CASE WHEN $4 THEN now() ELSE resolved_at END
         WHERE id = $1`,
        [flag.id, dto.resolutionStatus, req.authAdmin.adminId, isResolved]
      );

      let userActionApplied = 'none';
      if (flag.user_id) {
        if (dto.resolutionStatus === 'false_positive' && flag.resolution_status !== 'false_positive') {
          // Restore user's risk_score cleanly on false positive
          await client.query(
            `UPDATE users SET risk_score = GREATEST(0, risk_score - $2), updated_at = now() WHERE id = $1`,
            [flag.user_id, Number(flag.score_delta)]
          );
          userActionApplied = 'risk_score_restored';
        } else if (dto.actionOnUser === 'reset_risk') {
          await client.query(`UPDATE users SET risk_score = 0, updated_at = now() WHERE id = $1`, [flag.user_id]);
          userActionApplied = 'risk_reset';
        } else if (dto.actionOnUser === 'suspend' || dto.actionOnUser === 'ban') {
          const nextStatus = dto.actionOnUser === 'suspend' ? 'suspended' : 'banned';
          await client.query(`UPDATE users SET status = $2, updated_at = now() WHERE id = $1`, [
            flag.user_id,
            nextStatus,
          ]);
          await client.query(
            `UPDATE refresh_tokens SET revoked_at = now()
             WHERE actor_type = 'user' AND actor_id = $1 AND revoked_at IS NULL`,
            [flag.user_id]
          );
          userActionApplied = nextStatus;
        }
      }

      return {
        flagId: flag.id,
        previousStatus: flag.resolution_status,
        resolutionStatus: dto.resolutionStatus,
        userActionApplied,
      };
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'fraud_flag.resolved',
      resourceType: 'fraud_flags',
      resourceId: flagId,
      afterState: { ...result, note: dto.note },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return result;
  }
}

@Controller('admin/fraud')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminFraudController {
  constructor(private readonly fraud: FraudEngineService) {}

  @Get('summary')
  @RequirePermissions(ADMIN_PERMISSIONS.FRAUD_READ)
  summary() {
    return this.fraud.getFraudSummaryAdmin();
  }

  @Get('flags')
  @RequirePermissions(ADMIN_PERMISSIONS.FRAUD_READ)
  listFlags(@Query('status') status?: string, @Query('severity') severity?: string) {
    return this.fraud.listFlagsAdmin(status, severity);
  }

  @Get('assess-user/:userId')
  @RequirePermissions(ADMIN_PERMISSIONS.FRAUD_READ)
  assessUser(@Param('userId') userId: string, @Query('amountMinor') amountMinor?: string) {
    const amt = Number(amountMinor || 2000);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new BadRequestException({ code: 'INVALID_AMOUNT', message: 'amountMinor must be positive' });
    }
    return this.fraud.assessWithdrawalRisk(userId, amt);
  }

  @Patch('flags/:id/resolve')
  @RequirePermissions(ADMIN_PERMISSIONS.FRAUD_RESOLVE)
  resolveFlag(
    @Param('id') id: string,
    @Body() dto: ResolveFraudFlagDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.fraud.resolveFlag(id, dto, req);
  }
}

@Global()
@Module({
  imports: [AdminModule],
  controllers: [AdminFraudController],
  providers: [FraudEngineService],
  exports: [FraudEngineService],
})
export class FraudModule {}
