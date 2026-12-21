import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Min } from 'class-validator';
import { ADMIN_PERMISSIONS } from '@qashflow/shared';
import { DatabaseService } from '../../common/db/database.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import { LedgerModule, LedgerService } from '../ledger/ledger.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  type AuthenticatedAdminRequest,
} from '../auth/auth.guards';

class UpdateUserStatusDto {
  @IsIn(['active', 'suspended', 'banned'])
  status!: 'active' | 'suspended' | 'banned';

  @IsOptional()
  @IsString()
  reason?: string;
}

class UpdateCountryDto {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  codEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  cpaEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  cryptoPayoutAllowed?: boolean;

  @IsOptional()
  @IsInt()
  @Min(100)
  minWithdrawalMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  defaultShippingFeeMinor?: number;
}

class UpdateCurrencyDto {
  @IsOptional()
  @IsNumber()
  @Min(0.0001)
  ratePerUsd?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class AdminLedgerAdjustDto {
  @IsIn(['AVAILABLE', 'PENDING', 'POINTS'])
  bucket!: 'AVAILABLE' | 'PENDING' | 'POINTS';

  @IsIn(['credit', 'debit'])
  direction!: 'credit' | 'debit';

  @IsInt()
  @Min(1)
  amountMinor!: number;

  @IsString()
  @Length(3, 240)
  reason!: string;
}

class UpdateSettingDto {
  value!: Record<string, unknown>;
}

@Injectable()
export class AuditLogService {
  constructor(private readonly db: DatabaseService) {}

  async record(params: {
    actorType: 'admin' | 'system' | 'webhook';
    actorId?: string | null;
    action: string;
    resourceType: string;
    resourceId: string;
    beforeState?: unknown;
    afterState?: unknown;
    ip?: string;
    userAgent?: string;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO audit_logs
         (actor_type, actor_id, action, resource_type, resource_id, before_state, after_state, ip_address, user_agent)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::inet,$9)`,
      [
        params.actorType,
        params.actorId || null,
        params.action,
        params.resourceType,
        params.resourceId,
        params.beforeState !== undefined ? JSON.stringify(params.beforeState) : null,
        params.afterState !== undefined ? JSON.stringify(params.afterState) : null,
        params.ip && /^[\d.:a-fA-F]+$/.test(params.ip) ? params.ip : null,
        (params.userAgent || '').slice(0, 250) || null,
      ]
    );
  }
}

@Injectable()
export class AdminService {
  constructor(
    private readonly db: DatabaseService,
    private readonly geo: GeoService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditLogService
  ) {}

  async getOverview() {
    const [countsRes, ledgerHealth, recentAudits] = await Promise.all([
      this.db.query<{
        total_users: string;
        active_users: string;
        suspended_users: string;
        active_countries: string;
        active_currencies: string;
        total_available_minor: string;
        total_pending_minor: string;
        total_orders: string;
        pending_payouts: string;
        open_fraud_flags: string;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM users) AS total_users,
          (SELECT COUNT(*) FROM users WHERE status = 'active') AS active_users,
          (SELECT COUNT(*) FROM users WHERE status <> 'active') AS suspended_users,
          (SELECT COUNT(*) FROM countries WHERE is_active = true) AS active_countries,
          (SELECT COUNT(*) FROM currencies WHERE is_active = true) AS active_currencies,
          COALESCE((SELECT SUM(available_balance_minor) FROM wallets), 0) AS total_available_minor,
          COALESCE((SELECT SUM(pending_balance_minor) FROM wallets), 0) AS total_pending_minor,
          (SELECT COUNT(*) FROM orders) AS total_orders,
          (SELECT COUNT(*) FROM payout_requests WHERE status IN ('pending','risk_review')) AS pending_payouts,
          (SELECT COUNT(*) FROM fraud_flags WHERE resolution_status = 'open') AS open_fraud_flags
      `),
      this.ledger.reconcileSystem(),
      this.db.query<{
        id: string;
        actor_type: string;
        action: string;
        resource_type: string;
        resource_id: string;
        created_at: Date;
      }>(
        `SELECT id, actor_type, action, resource_type, resource_id, created_at
         FROM audit_logs ORDER BY created_at DESC LIMIT 10`
      ),
    ]);

    const c = countsRes.rows[0];
    return {
      kpis: {
        totalUsers: Number(c?.total_users || 0),
        activeUsers: Number(c?.active_users || 0),
        suspendedUsers: Number(c?.suspended_users || 0),
        activeCountries: Number(c?.active_countries || 0),
        activeCurrencies: Number(c?.active_currencies || 0),
        totalAvailableMinor: Number(c?.total_available_minor || 0),
        totalPendingMinor: Number(c?.total_pending_minor || 0),
        totalOrders: Number(c?.total_orders || 0),
        pendingPayouts: Number(c?.pending_payouts || 0),
        openFraudFlags: Number(c?.open_fraud_flags || 0),
      },
      ledgerReconciliation: ledgerHealth,
      recentAuditLogs: recentAudits.rows.map((r) => ({
        id: r.id,
        actorType: r.actor_type,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }

  async listUsers(search?: string, page = 1, limit = 25) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const offset = (safePage - 1) * safeLimit;
    const params: unknown[] = [];
    let whereSql = '';
    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      whereSql = `WHERE u.email ILIKE $1 OR p.full_name ILIKE $1 OR u.referral_code ILIKE $1`;
    }

    const [cnt, rows] = await Promise.all([
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM users u JOIN user_profiles p ON p.user_id = u.id ${whereSql}`,
        params
      ),
      this.db.query<{
        id: string;
        email: string;
        status: string;
        referral_code: string;
        risk_score: number;
        full_name: string;
        country_code: string;
        preferred_currency_code: string;
        available_balance_minor: string;
        pending_balance_minor: string;
        points_balance: string;
        created_at: Date;
      }>(
        `SELECT u.id, u.email, u.status, u.referral_code, u.risk_score,
                p.full_name, p.country_code, p.preferred_currency_code,
                COALESCE(w.available_balance_minor, 0) AS available_balance_minor,
                COALESCE(w.pending_balance_minor, 0) AS pending_balance_minor,
                COALESCE(w.points_balance, 0) AS points_balance,
                u.created_at
         FROM users u
         JOIN user_profiles p ON p.user_id = u.id
         LEFT JOIN wallets w ON w.user_id = u.id AND w.currency_code = 'USD'
         ${whereSql}
         ORDER BY u.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, safeLimit, offset]
      ),
    ]);

    return {
      __withMeta: true,
      data: rows.rows.map((r) => ({
        id: r.id,
        email: r.email,
        status: r.status,
        referralCode: r.referral_code,
        riskScore: Number(r.risk_score),
        fullName: r.full_name,
        countryCode: r.country_code.trim(),
        preferredCurrencyCode: r.preferred_currency_code.trim(),
        availableMinor: Number(r.available_balance_minor),
        pendingMinor: Number(r.pending_balance_minor),
        pointsBalance: Number(r.points_balance),
        createdAt: r.created_at.toISOString(),
      })),
      meta: { page: safePage, limit: safeLimit, total: Number(cnt.rows[0]?.cnt || 0) },
    };
  }

  async updateUserStatus(
    userId: string,
    dto: UpdateUserStatusDto,
    req: AuthenticatedAdminRequest
  ) {
    const beforeRes = await this.db.query<{ status: string }>(
      'SELECT status FROM users WHERE id = $1',
      [userId]
    );
    if (!beforeRes.rowCount) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' });
    }
    const before = beforeRes.rows[0];
    await this.db.query('UPDATE users SET status = $2, updated_at = now() WHERE id = $1', [
      userId,
      dto.status,
    ]);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'user.status_updated',
      resourceType: 'users',
      resourceId: userId,
      beforeState: before,
      afterState: { status: dto.status, reason: dto.reason || null },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { userId, status: dto.status };
  }

  async updateCountry(code: string, dto: UpdateCountryDto, req: AuthenticatedAdminRequest) {
    const before = await this.geo.getCountryOrThrow(code);
    const updates: string[] = [];
    const values: unknown[] = [before.code];

    if (dto.isActive !== undefined) {
      values.push(dto.isActive);
      updates.push(`is_active = $${values.length}`);
    }
    if (dto.codEnabled !== undefined) {
      values.push(dto.codEnabled);
      updates.push(`cod_enabled = $${values.length}`);
    }
    if (dto.cpaEnabled !== undefined) {
      values.push(dto.cpaEnabled);
      updates.push(`cpa_enabled = $${values.length}`);
    }
    if (dto.cryptoPayoutAllowed !== undefined) {
      values.push(dto.cryptoPayoutAllowed);
      updates.push(`crypto_payout_allowed = $${values.length}`);
    }
    if (dto.minWithdrawalMinor !== undefined) {
      values.push(dto.minWithdrawalMinor);
      updates.push(`min_withdrawal_minor = $${values.length}`);
    }
    if (dto.defaultShippingFeeMinor !== undefined) {
      values.push(dto.defaultShippingFeeMinor);
      updates.push(`default_shipping_fee_minor = $${values.length}`);
    }

    if (updates.length > 0) {
      updates.push('updated_at = now()');
      await this.db.query(`UPDATE countries SET ${updates.join(', ')} WHERE code = $1`, values);
      await this.geo.invalidateCache();
    }

    const after = await this.geo.getCountryOrThrow(before.code);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'country.updated',
      resourceType: 'countries',
      resourceId: before.code,
      beforeState: before,
      afterState: after,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return after;
  }

  async updateCurrency(code: string, dto: UpdateCurrencyDto, req: AuthenticatedAdminRequest) {
    const normalized = code.trim().toUpperCase();
    const before = await this.geo.getCurrencyOrDefault(normalized);
    if (before.code !== normalized) {
      throw new NotFoundException({ code: 'CURRENCY_NOT_FOUND', message: `Unknown currency: ${normalized}` });
    }
    const updates: string[] = [];
    const values: unknown[] = [normalized];
    if (dto.ratePerUsd !== undefined) {
      values.push(dto.ratePerUsd);
      updates.push(`rate_per_usd = $${values.length}`);
      updates.push('rate_updated_at = now()');
    }
    if (dto.isActive !== undefined) {
      values.push(dto.isActive);
      updates.push(`is_active = $${values.length}`);
    }
    if (updates.length > 0) {
      await this.db.query(`UPDATE currencies SET ${updates.join(', ')} WHERE code = $1`, values);
      await this.geo.invalidateCache();
    }
    const after = await this.geo.getCurrencyOrDefault(normalized);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'currency.updated',
      resourceType: 'currencies',
      resourceId: normalized,
      beforeState: before,
      afterState: after,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return after;
  }

  async adjustUserLedger(
    userId: string,
    idempotencyKey: string | undefined,
    dto: AdminLedgerAdjustDto,
    req: AuthenticatedAdminRequest
  ) {
    if (!idempotencyKey || !idempotencyKey.trim()) {
      throw new BadRequestException({
        code: 'MISSING_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key header is required for financial adjustments',
      });
    }
    const result = await this.ledger.postAdminAdjustment({
      idempotencyKey: idempotencyKey.trim(),
      userId,
      bucket: dto.bucket,
      direction: dto.direction,
      amountMinor: dto.amountMinor,
      reason: dto.reason.trim(),
      adminId: req.authAdmin.adminId,
    });
    if (!result.replayed) {
      await this.audit.record({
        actorType: 'admin',
        actorId: req.authAdmin.adminId,
        action: 'ledger.admin_adjustment',
        resourceType: 'wallets',
        resourceId: userId,
        afterState: { ...dto, transactionId: result.transactionId },
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
    }
    return result;
  }

  async listRoles() {
    const [roles, perms] = await Promise.all([
      this.db.query<{ id: string; code: string; name_ar: string; name_en: string; is_system_role: boolean }>(
        'SELECT id, code, name_ar, name_en, is_system_role FROM admin_roles ORDER BY code ASC'
      ),
      this.db.query<{ role_id: string; permission_key: string }>(
        'SELECT role_id, permission_key FROM admin_permissions ORDER BY permission_key ASC'
      ),
    ]);
    const permMap = new Map<string, string[]>();
    for (const p of perms.rows) {
      const list = permMap.get(p.role_id) || [];
      list.push(p.permission_key);
      permMap.set(p.role_id, list);
    }
    return roles.rows.map((r) => ({
      id: r.id,
      code: r.code,
      nameAr: r.name_ar,
      nameEn: r.name_en,
      isSystemRole: r.is_system_role,
      permissions: permMap.get(r.id) || [],
    }));
  }

  async listAuditLogs(page = 1, limit = 30) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const offset = (safePage - 1) * safeLimit;
    const [cnt, rows] = await Promise.all([
      this.db.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM audit_logs'),
      this.db.query<{
        id: string;
        actor_type: string;
        actor_id: string | null;
        action: string;
        resource_type: string;
        resource_id: string;
        before_state: unknown;
        after_state: unknown;
        ip_address: string | null;
        created_at: Date;
      }>(
        `SELECT id, actor_type, actor_id, action, resource_type, resource_id,
                before_state, after_state, ip_address, created_at
         FROM audit_logs
         ORDER BY created_at DESC
         LIMIT $1 OFFSET $2`,
        [safeLimit, offset]
      ),
    ]);

    return {
      __withMeta: true,
      data: rows.rows.map((r) => ({
        id: r.id,
        actorType: r.actor_type,
        actorId: r.actor_id,
        action: r.action,
        resourceType: r.resource_type,
        resourceId: r.resource_id,
        beforeState: r.before_state,
        afterState: r.after_state,
        ipAddress: r.ip_address,
        createdAt: r.created_at.toISOString(),
      })),
      meta: { page: safePage, limit: safeLimit, total: Number(cnt.rows[0]?.cnt || 0) },
    };
  }

  async getSettings() {
    const res = await this.db.query<{ key: string; value: unknown; updated_at: Date }>(
      'SELECT key, value, updated_at FROM system_settings ORDER BY key ASC'
    );
    const out: Record<string, unknown> = {};
    for (const r of res.rows) {
      out[r.key] = r.value;
    }
    return out;
  }

  async updateSetting(key: string, value: Record<string, unknown>, req: AuthenticatedAdminRequest) {
    const cleanKey = key.trim().toLowerCase();
    if (!/^[a-z0-9_]{2,64}$/.test(cleanKey)) {
      throw new BadRequestException({ code: 'INVALID_SETTING_KEY', message: 'Invalid setting key' });
    }
    const beforeRes = await this.db.query<{ value: unknown }>(
      'SELECT value FROM system_settings WHERE key = $1',
      [cleanKey]
    );
    await this.db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ($1, $2::jsonb, $3, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [cleanKey, JSON.stringify(value), req.authAdmin.adminId]
    );
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'settings.updated',
      resourceType: 'system_settings',
      resourceId: cleanKey,
      beforeState: beforeRes.rows[0]?.value || null,
      afterState: value,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { key: cleanKey, value };
  }
}

@Controller('admin')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly geo: GeoService,
    private readonly ledger: LedgerService
  ) {}

  @Get('overview')
  @RequirePermissions(ADMIN_PERMISSIONS.OVERVIEW_READ)
  overview() {
    return this.admin.getOverview();
  }

  @Get('users')
  @RequirePermissions(ADMIN_PERMISSIONS.USERS_READ)
  users(@Query('search') search?: string, @Query('page') page?: string, @Query('limit') limit?: string) {
    return this.admin.listUsers(search, Number(page || 1), Number(limit || 25));
  }

  @Patch('users/:id/status')
  @RequirePermissions(ADMIN_PERMISSIONS.USERS_WRITE)
  updateUserStatus(
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.admin.updateUserStatus(id, dto, req);
  }

  @Get('countries')
  @RequirePermissions(ADMIN_PERMISSIONS.COUNTRIES_READ)
  countries() {
    return this.geo.listCountries(true);
  }

  @Patch('countries/:code')
  @RequirePermissions(ADMIN_PERMISSIONS.COUNTRIES_WRITE)
  updateCountry(
    @Param('code') code: string,
    @Body() dto: UpdateCountryDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.admin.updateCountry(code, dto, req);
  }

  @Get('currencies')
  @RequirePermissions(ADMIN_PERMISSIONS.CURRENCIES_READ)
  currencies() {
    return this.geo.listCurrencies(true);
  }

  @Patch('currencies/:code')
  @RequirePermissions(ADMIN_PERMISSIONS.CURRENCIES_WRITE)
  updateCurrency(
    @Param('code') code: string,
    @Body() dto: UpdateCurrencyDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.admin.updateCurrency(code, dto, req);
  }

  @Get('ledger/reconcile')
  @RequirePermissions(ADMIN_PERMISSIONS.WALLETS_READ)
  reconcile() {
    return this.ledger.reconcileSystem();
  }

  @Post('wallets/:userId/adjust')
  @RequirePermissions(ADMIN_PERMISSIONS.LEDGER_ADJUST)
  adjustWallet(
    @Param('userId') userId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: AdminLedgerAdjustDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.admin.adjustUserLedger(userId, idempotencyKey, dto, req);
  }

  @Get('roles')
  @RequirePermissions(ADMIN_PERMISSIONS.ROLES_READ)
  roles() {
    return this.admin.listRoles();
  }

  @Get('audit-logs')
  @RequirePermissions(ADMIN_PERMISSIONS.AUDIT_READ)
  auditLogs(@Query('page') page?: string, @Query('limit') limit?: string) {
    return this.admin.listAuditLogs(Number(page || 1), Number(limit || 30));
  }

  @Get('settings')
  @RequirePermissions(ADMIN_PERMISSIONS.SETTINGS_READ)
  settings() {
    return this.admin.getSettings();
  }

  @Patch('settings/:key')
  @RequirePermissions(ADMIN_PERMISSIONS.SETTINGS_WRITE)
  updateSetting(
    @Param('key') key: string,
    @Body() dto: UpdateSettingDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.admin.updateSetting(key, dto.value, req);
  }
}

@Module({
  imports: [GeoModule, LedgerModule],
  controllers: [AdminController],
  providers: [AuditLogService, AdminService],
  exports: [AuditLogService],
})
export class AdminModule {}
