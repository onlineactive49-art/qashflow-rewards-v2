import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';
import { ADMIN_PERMISSIONS, convertUsdMinorToDisplay, type LanguageCode } from '@qashflow/shared';
import { DatabaseService } from '../../common/db/database.module';
import { AdminModule, AuditLogService } from '../admin/admin.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  UserAuthGuard,
  type AuthenticatedAdminRequest,
  type AuthenticatedUserRequest,
} from '../auth/auth.guards';
import { GeoModule, GeoService } from '../geo/geo.module';

class UpdateReferralSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3)
  maxLevels?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(30)
  level1Pct?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(20)
  level2Pct?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10)
  level3Pct?: number;

  @IsOptional()
  @IsNumber()
  @Min(10)
  @Max(90)
  maxMarginAllocationPct?: number;

  /**
   * Explicitly validated to enforce ZERO recruitment/signup cash bonus.
   */
  @IsOptional()
  @IsNumber()
  signupBonusMinor?: number;

  /**
   * Explicitly validated to enforce ZERO deposit/pack commissions.
   */
  @IsOptional()
  @IsNumber()
  depositCommissionPct?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  codClearingHours?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  digitalRefundWindowDays?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  cpaHoldDays?: number;
}

function maskDisplayName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) return parts[0] || 'Member';
  return `${parts[0]} ${parts[1][0]}.`;
}

@Injectable()
export class ReferralsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly geo: GeoService,
    private readonly audit: AuditLogService
  ) {}

  async getAffiliateSettings() {
    const res = await this.db.query<{ value: Record<string, unknown> }>(
      `SELECT value FROM system_settings WHERE key = 'affiliate'`
    );
    const raw = res.rows[0]?.value || {};
    return {
      enabled: raw.enabled !== false,
      maxLevels: Number(raw.maxLevels ?? 3),
      level1Pct: Number(raw.level1Pct ?? 10),
      level2Pct: Number(raw.level2Pct ?? 5),
      level3Pct: Number(raw.level3Pct ?? 2),
      maxMarginAllocationPct: Number(raw.maxMarginAllocationPct ?? 85),
      signupBonusMinor: 0,
      depositCommissionPct: 0,
      codClearingHours: Number(raw.codClearingHours ?? 48),
      digitalRefundWindowDays: Number(raw.digitalRefundWindowDays ?? 7),
      cpaHoldDays: Number(raw.cpaHoldDays ?? 7),
    };
  }

  async getUserReferralSummary(userId: string) {
    const [uRes, settings, levelsRes] = await Promise.all([
      this.db.query<{
        referral_code: string;
        language_code: string;
        preferred_currency_code: string;
      }>(
        `SELECT u.referral_code, p.language_code, p.preferred_currency_code
         FROM users u JOIN user_profiles p ON p.user_id = u.id
         WHERE u.id = $1`,
        [userId]
      ),
      this.getAffiliateSettings(),
      this.db.query<{
        level: number;
        members_count: string;
        active_sellers: string;
        pending_minor: string;
        available_minor: string;
        reversed_minor: string;
      }>(
        `WITH member_levels AS (
           SELECT r.level, r.descendant_user_id
           FROM referrals r
           WHERE r.ancestor_user_id = $1
         )
         SELECT
           lvl.level,
           COUNT(DISTINCT ml.descendant_user_id) AS members_count,
           COUNT(DISTINCT CASE
             WHEN EXISTS (
               SELECT 1 FROM orders o
               WHERE o.affiliate_user_id = ml.descendant_user_id AND o.order_status IN ('delivered','completed')
             ) OR EXISTS (
               SELECT 1 FROM cpa_conversions cc
               WHERE cc.user_id = ml.descendant_user_id AND cc.status = 'approved'
             ) THEN ml.descendant_user_id END) AS active_sellers,
           COALESCE((SELECT SUM(amount_minor) FROM referral_commissions rc WHERE rc.beneficiary_user_id = $1 AND rc.level = lvl.level AND rc.status = 'pending'), 0) AS pending_minor,
           COALESCE((SELECT SUM(amount_minor) FROM referral_commissions rc WHERE rc.beneficiary_user_id = $1 AND rc.level = lvl.level AND rc.status = 'available'), 0) AS available_minor,
           COALESCE((SELECT SUM(amount_minor) FROM referral_commissions rc WHERE rc.beneficiary_user_id = $1 AND rc.level = lvl.level AND rc.status = 'reversed'), 0) AS reversed_minor
         FROM (VALUES (1), (2), (3)) AS lvl(level)
         LEFT JOIN member_levels ml ON ml.level = lvl.level
         GROUP BY lvl.level
         ORDER BY lvl.level ASC`,
        [userId]
      ),
    ]);

    const user = uRes.rows[0];
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' });

    const lang = (user.language_code.trim() as LanguageCode) || 'ar';
    const curr = await this.geo.getCurrencyOrDefault(user.preferred_currency_code.trim());
    const fmt = (m: number) => convertUsdMinorToDisplay(m, curr, lang).formatted;

    const levels = levelsRes.rows.map((r) => {
      const ratePct = r.level === 1 ? settings.level1Pct : r.level === 2 ? settings.level2Pct : settings.level3Pct;
      const pendingMinor = Number(r.pending_minor);
      const availableMinor = Number(r.available_minor);
      const reversedMinor = Number(r.reversed_minor);
      return {
        level: Number(r.level),
        ratePct,
        membersCount: Number(r.members_count),
        activeSellersCount: Number(r.active_sellers),
        pendingMinor,
        availableMinor,
        reversedMinor,
        pendingFormatted: fmt(pendingMinor),
        availableFormatted: fmt(availableMinor),
      };
    });

    const totalMembers = levels.reduce((s, x) => s + x.membersCount, 0);
    const totalActiveSellers = levels.reduce((s, x) => s + x.activeSellersCount, 0);
    const totalPendingMinor = levels.reduce((s, x) => s + x.pendingMinor, 0);
    const totalAvailableMinor = levels.reduce((s, x) => s + x.availableMinor, 0);
    const totalReversedMinor = levels.reduce((s, x) => s + x.reversedMinor, 0);

    return {
      referralCode: user.referral_code,
      invitePath: `/?ref=${encodeURIComponent(user.referral_code)}`,
      displayCurrency: curr.code,
      policy: {
        model: 'multi_level_sales_affiliate',
        maxLevels: settings.maxLevels,
        level1Pct: settings.level1Pct,
        level2Pct: settings.level2Pct,
        level3Pct: settings.level3Pct,
        signupBonusMinor: 0,
        depositCommissionPct: 0,
        disclosureAr:
          'برنامج تسويق بالمبيعات الحقيقية فقط (3 مستويات): لا توجد أي مكافأة على مجرد التسجيل أو الإيداع، وتُحتسب العمولات حصراً كنسبة من هامش المبيعات والتحويلات المؤهلة.',
        disclosureEn:
          'Verified Sales Affiliate Program (3 Levels): Zero cash reward for signups or deposits; commissions accrue strictly from eligible verified sales margin.',
      },
      totals: {
        totalMembers,
        totalActiveSellers,
        totalPendingMinor,
        totalAvailableMinor,
        totalReversedMinor,
        totalPendingFormatted: fmt(totalPendingMinor),
        totalAvailableFormatted: fmt(totalAvailableMinor),
      },
      levels,
    };
  }

  async getUserReferralTree(userId: string, revealFullEmail = false) {
    const res = await this.db.query<{
      descendant_user_id: string;
      level: number;
      joined_at: Date;
      full_name: string;
      email: string;
      country_code: string;
      status: string;
      direct_sponsor_name: string | null;
      verified_sales_count: string;
      earned_for_me_minor: string;
    }>(
      `SELECT
         r.descendant_user_id,
         r.level,
         u.created_at AS joined_at,
         p.full_name,
         u.email,
         p.country_code,
         u.status,
         sp_p.full_name AS direct_sponsor_name,
         (SELECT COUNT(*) FROM orders o WHERE o.affiliate_user_id = r.descendant_user_id AND o.order_status IN ('delivered','completed')) AS verified_sales_count,
         COALESCE((SELECT SUM(amount_minor) FROM referral_commissions rc WHERE rc.beneficiary_user_id = $1 AND rc.source_user_id = r.descendant_user_id AND rc.status IN ('pending','available')), 0) AS earned_for_me_minor
       FROM referrals r
       JOIN users u ON u.id = r.descendant_user_id
       JOIN user_profiles p ON p.user_id = u.id
       LEFT JOIN user_profiles sp_p ON sp_p.user_id = u.referred_by_user_id
       WHERE r.ancestor_user_id = $1
       ORDER BY r.level ASC, u.created_at DESC
       LIMIT 200`,
      [userId]
    );

    const nodes = res.rows.map((r) => ({
      userId: r.descendant_user_id,
      level: Number(r.level),
      displayName: revealFullEmail ? r.full_name : maskDisplayName(r.full_name),
      ...(revealFullEmail ? { email: r.email } : {}),
      countryCode: r.country_code.trim(),
      status: r.status,
      directSponsorName: r.direct_sponsor_name ? (revealFullEmail ? r.direct_sponsor_name : maskDisplayName(r.direct_sponsor_name)) : null,
      verifiedSalesCount: Number(r.verified_sales_count),
      earnedForMeMinor: Number(r.earned_for_me_minor),
      joinedAt: r.joined_at.toISOString(),
    }));

    return {
      level1: nodes.filter((n) => n.level === 1),
      level2: nodes.filter((n) => n.level === 2),
      level3: nodes.filter((n) => n.level === 3),
      totalCount: nodes.length,
    };
  }

  async getUserReferralCommissions(userId: string, level?: number) {
    const params: unknown[] = [userId];
    let filter = '';
    if (level && [1, 2, 3].includes(level)) {
      params.push(level);
      filter = `AND rc.level = $2`;
    }
    const res = await this.db.query<{
      id: string;
      level: number;
      source_event_type: string;
      source_event_id: string;
      eligible_margin_minor: string;
      commission_rate_pct: string;
      amount_minor: string;
      status: string;
      created_at: Date;
      source_name: string;
    }>(
      `SELECT rc.*, p.full_name AS source_name
       FROM referral_commissions rc
       JOIN user_profiles p ON p.user_id = rc.source_user_id
       WHERE rc.beneficiary_user_id = $1 ${filter}
       ORDER BY rc.created_at DESC
       LIMIT 100`,
      params
    );
    return res.rows.map((r) => ({
      id: r.id,
      level: Number(r.level),
      sourceEventType: r.source_event_type,
      sourceEventId: r.source_event_id,
      sourceMemberName: maskDisplayName(r.source_name),
      eligibleMarginMinor: Number(r.eligible_margin_minor),
      commissionRatePct: Number(r.commission_rate_pct),
      amountMinor: Number(r.amount_minor),
      status: r.status,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async getAdminReferralAnalytics() {
    const [settings, totalsRes, topLeadersRes] = await Promise.all([
      this.getAffiliateSettings(),
      this.db.query<{
        total_edges: string;
        l1_edges: string;
        l2_edges: string;
        l3_edges: string;
        pending_minor: string;
        available_minor: string;
        reversed_minor: string;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM referrals) AS total_edges,
          (SELECT COUNT(*) FROM referrals WHERE level = 1) AS l1_edges,
          (SELECT COUNT(*) FROM referrals WHERE level = 2) AS l2_edges,
          (SELECT COUNT(*) FROM referrals WHERE level = 3) AS l3_edges,
          COALESCE((SELECT SUM(amount_minor) FROM referral_commissions WHERE status = 'pending'), 0) AS pending_minor,
          COALESCE((SELECT SUM(amount_minor) FROM referral_commissions WHERE status = 'available'), 0) AS available_minor,
          COALESCE((SELECT SUM(amount_minor) FROM referral_commissions WHERE status = 'reversed'), 0) AS reversed_minor
      `),
      this.db.query<{
        user_id: string;
        email: string;
        full_name: string;
        country_code: string;
        team_size: string;
        earned_minor: string;
        sales_events: string;
      }>(`
        SELECT
          u.id AS user_id,
          u.email,
          p.full_name,
          p.country_code,
          (SELECT COUNT(*) FROM referrals r WHERE r.ancestor_user_id = u.id) AS team_size,
          COALESCE(SUM(CASE WHEN rc.status IN ('pending','available') THEN rc.amount_minor ELSE 0 END), 0) AS earned_minor,
          COUNT(rc.id) AS sales_events
        FROM users u
        JOIN user_profiles p ON p.user_id = u.id
        LEFT JOIN referral_commissions rc ON rc.beneficiary_user_id = u.id
        WHERE EXISTS (SELECT 1 FROM referrals r WHERE r.ancestor_user_id = u.id)
        GROUP BY u.id, u.email, p.full_name, p.country_code
        ORDER BY earned_minor DESC, team_size DESC
        LIMIT 20
      `),
    ]);

    const t = totalsRes.rows[0];
    return {
      settings,
      totals: {
        totalReferralEdges: Number(t?.total_edges || 0),
        level1Edges: Number(t?.l1_edges || 0),
        level2Edges: Number(t?.l2_edges || 0),
        level3Edges: Number(t?.l3_edges || 0),
        pendingCommissionsMinor: Number(t?.pending_minor || 0),
        availableCommissionsMinor: Number(t?.available_minor || 0),
        reversedCommissionsMinor: Number(t?.reversed_minor || 0),
      },
      topSalesLeaders: topLeadersRes.rows.map((r) => ({
        userId: r.user_id,
        email: r.email,
        fullName: r.full_name,
        countryCode: r.country_code.trim(),
        teamSize: Number(r.team_size),
        earnedMinor: Number(r.earned_minor),
        qualifiedSalesEvents: Number(r.sales_events),
      })),
    };
  }

  async updateReferralSettingsAdmin(dto: UpdateReferralSettingsDto, req: AuthenticatedAdminRequest) {
    // Hard anti-pyramid legal compliance guards
    if (dto.signupBonusMinor !== undefined && dto.signupBonusMinor > 0) {
      throw new BadRequestException({
        code: 'RECRUITMENT_BONUS_PROHIBITED',
        message: 'Cash signup/recruitment bonuses are strictly prohibited; commissions must originate only from verified sales.',
      });
    }
    if (dto.depositCommissionPct !== undefined && dto.depositCommissionPct > 0) {
      throw new BadRequestException({
        code: 'DEPOSIT_COMMISSION_PROHIBITED',
        message: 'Deposit or starter-pack commissions are strictly prohibited.',
      });
    }

    const cur = await this.getAffiliateSettings();
    const next = {
      enabled: dto.enabled ?? cur.enabled,
      maxLevels: dto.maxLevels ?? cur.maxLevels,
      level1Pct: dto.level1Pct ?? cur.level1Pct,
      level2Pct: dto.level2Pct ?? cur.level2Pct,
      level3Pct: dto.level3Pct ?? cur.level3Pct,
      maxMarginAllocationPct: dto.maxMarginAllocationPct ?? cur.maxMarginAllocationPct,
      signupBonusMinor: 0,
      depositCommissionPct: 0,
      codClearingHours: dto.codClearingHours ?? cur.codClearingHours,
      digitalRefundWindowDays: dto.digitalRefundWindowDays ?? cur.digitalRefundWindowDays,
      cpaHoldDays: dto.cpaHoldDays ?? cur.cpaHoldDays,
    };

    if (next.level1Pct + next.level2Pct + next.level3Pct > next.maxMarginAllocationPct) {
      throw new BadRequestException({
        code: 'REFERRAL_RATES_EXCEED_MARGIN_CAP',
        message: 'Combined L1 + L2 + L3 rates cannot exceed maxMarginAllocationPct',
      });
    }

    await this.db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ('affiliate', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next), req.authAdmin.adminId]
    );

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'referral_settings.updated',
      resourceType: 'system_settings',
      resourceId: 'affiliate',
      beforeState: cur,
      afterState: next,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return next;
  }
}

@Controller('referrals')
@UseGuards(UserAuthGuard)
export class UserReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get('summary')
  getSummary(@Req() req: AuthenticatedUserRequest) {
    return this.referrals.getUserReferralSummary(req.authUser.userId);
  }

  @Get('tree')
  getTree(@Req() req: AuthenticatedUserRequest) {
    return this.referrals.getUserReferralTree(req.authUser.userId, false);
  }

  @Get('commissions')
  getCommissions(@Req() req: AuthenticatedUserRequest, @Query('level') level?: string) {
    return this.referrals.getUserReferralCommissions(req.authUser.userId, level ? Number(level) : undefined);
  }
}

@Controller('admin/referrals')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get('analytics')
  @RequirePermissions(ADMIN_PERMISSIONS.AFFILIATE_READ)
  analytics() {
    return this.referrals.getAdminReferralAnalytics();
  }

  @Get('tree/:userId')
  @RequirePermissions(ADMIN_PERMISSIONS.AFFILIATE_READ)
  inspectUserTree(@Param('userId') userId: string) {
    return this.referrals.getUserReferralTree(userId, true);
  }

  @Put('settings')
  @RequirePermissions(ADMIN_PERMISSIONS.COMMISSIONS_WRITE)
  updateSettings(@Body() dto: UpdateReferralSettingsDto, @Req() req: AuthenticatedAdminRequest) {
    return this.referrals.updateReferralSettingsAdmin(dto, req);
  }
}

@Module({
  imports: [GeoModule, AdminModule],
  controllers: [UserReferralsController, AdminReferralsController],
  providers: [ReferralsService],
  exports: [ReferralsService],
})
export class ReferralsModule {}
