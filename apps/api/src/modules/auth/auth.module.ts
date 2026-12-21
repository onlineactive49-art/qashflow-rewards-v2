import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Injectable,
  Module,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { IsEmail, IsIn, IsOptional, IsString, Length, MinLength } from 'class-validator';
import type { Request } from 'express';
import * as jwt from 'jsonwebtoken';
import * as crypto from 'crypto';
import { ENV } from '../../common/config/env';
import { CryptoService } from '../../common/crypto/crypto.module';
import { getClientIp } from '../../common/http/client-ip';
import { DatabaseService } from '../../common/db/database.module';
import { RedisService } from '../../common/redis/redis.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import { LedgerModule, LedgerService } from '../ledger/ledger.module';
import { FraudEngineService } from '../fraud/fraud.module';
import { AdminAuthGuard, PermissionsGuard, UserAuthGuard } from './auth.guards';

class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  @IsString()
  @Length(2, 120)
  fullName!: string;

  @IsOptional()
  @IsIn(['ar', 'fr', 'en'])
  languageCode?: 'ar' | 'fr' | 'en';

  @IsOptional()
  @IsString()
  @Length(2, 2)
  countryCode?: string;

  @IsOptional()
  @IsString()
  @Length(4, 24)
  referralCode?: string;
}

class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  password!: string;
}

class RefreshDto {
  @IsString()
  @MinLength(20)
  refreshToken!: string;
}

class AdminBootstrapDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(10)
  password!: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly cryptoService: CryptoService,
    private readonly geo: GeoService,
    private readonly ledger: LedgerService,
    private readonly fraud: FraudEngineService
  ) {}

  private generateReferralCode(): string {
    return `QF${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  }

  private signAccessToken(payload: Record<string, unknown>): string {
    return jwt.sign(payload, ENV.JWT_ACCESS_SECRET, { expiresIn: '15m' });
  }

  private async issueRefreshToken(params: {
    actorType: 'user' | 'admin';
    actorId: string;
    familyId?: string;
    ip?: string;
    userAgent?: string;
  }): Promise<{ rawToken: string; tokenId: string; familyId: string }> {
    const rawToken = this.cryptoService.randomTokenHex(40);
    const tokenHash = this.cryptoService.sha256Hex(rawToken);
    const familyId = params.familyId || crypto.randomUUID();
    const res = await this.db.query<{ id: string }>(
      `INSERT INTO refresh_tokens (actor_type, actor_id, family_id, token_hash, expires_at, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, now() + interval '30 days', $5::inet, $6)
       RETURNING id`,
      [
        params.actorType,
        params.actorId,
        familyId,
        tokenHash,
        params.ip && /^[\d.:a-fA-F]+$/.test(params.ip) ? params.ip : null,
        (params.userAgent || '').slice(0, 250) || null,
      ]
    );
    return { rawToken, tokenId: res.rows[0].id, familyId };
  }

  private async enforceRateLimit(key: string, limit: number, windowSec: number): Promise<void> {
    const rl = await this.redis.checkRateLimit(key, limit, windowSec);
    if (!rl.allowed) {
      throw new HttpException(
        { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Please retry shortly.' },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  async registerUser(
    dto: RegisterDto,
    ip?: string,
    userAgent?: string,
    deviceSignal?: string,
    edgeCountry?: string
  ) {
    await this.enforceRateLimit(`rl:auth:reg:${ip || 'local'}`, 20, 60);

    // Country (and therefore currency, COD/CPA eligibility and payout rules) follows where the user
    // actually is: the CDN geo header wins. The client-sent countryCode is only a fallback when no
    // edge header exists (local dev / direct access), so users cannot pick a more favourable country.
    const edgePick = edgeCountry
      ? await this.geo.detectCountry({ cfCountry: edgeCountry })
      : null;
    const detected =
      edgePick && edgePick.detectedBy === 'edge_header'
        ? edgePick
        : await this.geo.detectCountry({ overrideCode: dto.countryCode });
    const country = detected.country;
    const currencyCode = country.defaultCurrencyCode;
    const lang = dto.languageCode || 'ar';
    const passwordHash = this.cryptoService.hashPassword(dto.password);
    const myRefCode = this.generateReferralCode();

    const created = await this.db.withTransaction(async (client) => {
      const exists = await client.query('SELECT id FROM users WHERE email = $1', [dto.email.trim()]);
      if (exists.rowCount && exists.rowCount > 0) {
        throw new ConflictException({ code: 'EMAIL_ALREADY_EXISTS', message: 'Email is already registered' });
      }

      let sponsorId: string | null = null;
      if (dto.referralCode) {
        const sp = await client.query<{ id: string }>(
          'SELECT id FROM users WHERE referral_code = $1 AND status = $2',
          [dto.referralCode.trim().toUpperCase(), 'active']
        );
        if (sp.rowCount && sp.rowCount > 0) {
          sponsorId = sp.rows[0].id;
        }
      }

      const userRes = await client.query<{ id: string; email: string; referral_code: string }>(
        `INSERT INTO users (email, password_hash, oauth_provider, status, referral_code, referred_by_user_id)
         VALUES ($1, $2, 'local', 'active', $3, $4)
         RETURNING id, email, referral_code`,
        [dto.email.trim(), passwordHash, myRefCode, sponsorId]
      );
      const user = userRes.rows[0];

      await client.query(
        `INSERT INTO user_profiles (user_id, full_name, language_code, country_code, preferred_currency_code)
         VALUES ($1, $2, $3, $4, $5)`,
        [user.id, dto.fullName.trim(), lang, country.code, currencyCode]
      );

      // Provision wallet and 4 double-entry ledger accounts (ZERO signup cash bonus per V2 legal compliance)
      await this.ledger.ensureUserWalletAndAccounts(client, user.id);

      // Populate 3-level Closure Table (referrals) strictly for future eligible-sale commissions
      if (sponsorId) {
        await client.query(
          `INSERT INTO referrals (ancestor_user_id, descendant_user_id, level) VALUES ($1, $2, 1)`,
          [sponsorId, user.id]
        );
        const uplines = await client.query<{ ancestor_user_id: string; level: number }>(
          `SELECT ancestor_user_id, level FROM referrals WHERE descendant_user_id = $1 AND level < 3`,
          [sponsorId]
        );
        for (const up of uplines.rows) {
          await client.query(
            `INSERT INTO referrals (ancestor_user_id, descendant_user_id, level)
             VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
            [up.ancestor_user_id, user.id, up.level + 1]
          );
        }
      }

      return { ...user, sponsorId };
    });

    await this.fraud
      .evaluateRegistrationSignals({
        userId: created.id,
        sponsorId: created.sponsorId,
        ip,
        userAgent,
        deviceSignal,
      })
      .catch(() => {});

    const accessToken = this.signAccessToken({
      sub: created.id,
      email: created.email,
      actorType: 'user',
    });
    const refresh = await this.issueRefreshToken({
      actorType: 'user',
      actorId: created.id,
      ip,
      userAgent,
    });

    return {
      accessToken,
      refreshToken: refresh.rawToken,
      user: {
        id: created.id,
        email: created.email,
        fullName: dto.fullName.trim(),
        referralCode: created.referral_code,
        languageCode: lang,
        countryCode: country.code,
        preferredCurrencyCode: currencyCode,
      },
    };
  }

  async loginUser(dto: LoginDto, ip?: string, userAgent?: string) {
    await this.enforceRateLimit(`rl:auth:login:${ip || 'local'}`, 25, 60);

    const res = await this.db.query<{
      id: string;
      email: string;
      password_hash: string | null;
      status: string;
      referral_code: string;
      full_name: string;
      language_code: string;
      country_code: string;
      preferred_currency_code: string;
    }>(
      `SELECT u.id, u.email, u.password_hash, u.status, u.referral_code,
              p.full_name, p.language_code, p.country_code, p.preferred_currency_code
       FROM users u
       JOIN user_profiles p ON p.user_id = u.id
       WHERE u.email = $1`,
      [dto.email.trim()]
    );

    const user = res.rows[0];
    if (!user || !this.cryptoService.verifyPassword(dto.password, user.password_hash)) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }
    if (user.status !== 'active') {
      throw new ForbiddenException({ code: 'ACCOUNT_NOT_ACTIVE', message: `Account status is ${user.status}` });
    }

    await this.db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);

    const accessToken = this.signAccessToken({
      sub: user.id,
      email: user.email,
      actorType: 'user',
    });
    const refresh = await this.issueRefreshToken({
      actorType: 'user',
      actorId: user.id,
      ip,
      userAgent,
    });

    return {
      accessToken,
      refreshToken: refresh.rawToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        referralCode: user.referral_code,
        languageCode: user.language_code.trim(),
        countryCode: user.country_code.trim(),
        preferredCurrencyCode: user.preferred_currency_code.trim(),
      },
    };
  }

  /**
   * Refresh token rotation with automatic token-family revocation on reuse detection!
   */
  async rotateRefreshToken(rawToken: string, ip?: string, userAgent?: string) {
    const hash = this.cryptoService.sha256Hex(rawToken);
    const res = await this.db.query<{
      id: string;
      actor_type: 'user' | 'admin';
      actor_id: string;
      family_id: string;
      expires_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT id, actor_type, actor_id, family_id, expires_at, revoked_at
       FROM refresh_tokens WHERE token_hash = $1`,
      [hash]
    );

    const row = res.rows[0];
    if (!row) {
      throw new UnauthorizedException({ code: 'INVALID_REFRESH_TOKEN', message: 'Refresh token not recognized' });
    }

    if (!row.revoked_at && row.expires_at.getTime() <= Date.now()) {
      throw new UnauthorizedException({ code: 'REFRESH_TOKEN_EXPIRED', message: 'Refresh token expired' });
    }

    // Atomically claim the token: of two concurrent requests with the same token only one wins,
    // so a session can never fork into two valid token chains.
    const claimed = row.revoked_at
      ? { rowCount: 0 }
      : await this.db.query(
          `UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`,
          [row.id]
        );

    // Reuse detection: an already-revoked token was replayed -> revoke entire family immediately!
    if (!claimed.rowCount) {
      await this.db.query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`,
        [row.family_id]
      );
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_REUSE_DETECTED',
        message: 'Refresh token reuse detected. All sessions in this family were revoked.',
      });
    }

    const next = await this.issueRefreshToken({
      actorType: row.actor_type,
      actorId: row.actor_id,
      familyId: row.family_id,
      ip,
      userAgent,
    });

    await this.db.query(`UPDATE refresh_tokens SET replaced_by = $2 WHERE id = $1`, [row.id, next.tokenId]);

    if (row.actor_type === 'user') {
      const uRes = await this.db.query<{ id: string; email: string; status: string }>(
        'SELECT id, email, status FROM users WHERE id = $1',
        [row.actor_id]
      );
      const u = uRes.rows[0];
      if (!u || u.status !== 'active') {
        throw new UnauthorizedException({ code: 'ACCOUNT_INACTIVE', message: 'Account is not active' });
      }
      return {
        accessToken: this.signAccessToken({ sub: u.id, email: u.email, actorType: 'user' }),
        refreshToken: next.rawToken,
      };
    }

    const admin = await this.loadAdminWithPermissions(row.actor_id);
    if (!admin || !admin.isActive) {
      throw new UnauthorizedException({ code: 'ADMIN_INACTIVE', message: 'Admin account is inactive' });
    }
    return {
      accessToken: this.signAccessToken({
        sub: admin.id,
        email: admin.email,
        actorType: 'admin',
        roleCode: admin.roleCode,
        permissions: admin.permissions,
      }),
      refreshToken: next.rawToken,
    };
  }

  async revokeRefreshToken(rawToken: string): Promise<{ revoked: boolean }> {
    const hash = this.cryptoService.sha256Hex(rawToken);
    await this.db.query(
      `UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hash]
    );
    return { revoked: true };
  }

  async getAdminBootstrapStatus(): Promise<{ bootstrapped: boolean }> {
    const res = await this.db.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM admin_users');
    return { bootstrapped: Number(res.rows[0]?.cnt || 0) > 0 };
  }

  async bootstrapFirstAdmin(dto: AdminBootstrapDto, ip?: string, userAgent?: string) {
    const admin = await this.db.withTransaction(async (client) => {
      // Advisory lock prevents concurrent bootstrap races
      await client.query(`SELECT pg_advisory_xact_lock(99202601)`);
      const existing = await client.query<{ cnt: string }>('SELECT COUNT(*) AS cnt FROM admin_users');
      if (Number(existing.rows[0]?.cnt || 0) > 0) {
        throw new ConflictException({
          code: 'ADMIN_ALREADY_BOOTSTRAPPED',
          message: 'Primary Super Admin is already configured. Please sign in.',
        });
      }

      const roleRes = await client.query<{ id: string }>(
        `SELECT id FROM admin_roles WHERE code = 'super_admin'`
      );
      if (!roleRes.rowCount) {
        throw new BadRequestException({ code: 'ROLES_NOT_SEEDED', message: 'Run db:seed first' });
      }

      const hash = this.cryptoService.hashPassword(dto.password);
      const ins = await client.query<{ id: string; email: string }>(
        `INSERT INTO admin_users (email, password_hash, role_id, is_active)
         VALUES ($1, $2, $3, true)
         RETURNING id, email`,
        [dto.email.trim(), hash, roleRes.rows[0].id]
      );

      await client.query(
        `INSERT INTO audit_logs (actor_type, actor_id, action, resource_type, resource_id, after_state, ip_address)
         VALUES ('admin', $1::uuid, 'admin.bootstrapped', 'admin_users', $2, $3::jsonb, $4::inet)`,
        [
          ins.rows[0].id,
          ins.rows[0].id,
          JSON.stringify({ email: ins.rows[0].email, role: 'super_admin' }),
          ip && /^[\d.:a-fA-F]+$/.test(ip) ? ip : null,
        ]
      );

      return ins.rows[0];
    });

    const full = await this.loadAdminWithPermissions(admin.id);
    if (!full) throw new UnauthorizedException();

    const accessToken = this.signAccessToken({
      sub: full.id,
      email: full.email,
      actorType: 'admin',
      roleCode: full.roleCode,
      permissions: full.permissions,
    });
    const refresh = await this.issueRefreshToken({
      actorType: 'admin',
      actorId: full.id,
      ip,
      userAgent,
    });

    return { accessToken, refreshToken: refresh.rawToken, admin: full };
  }

  async loginAdmin(dto: LoginDto, ip?: string, userAgent?: string) {
    await this.enforceRateLimit(`rl:auth:admin:${ip || 'local'}`, 20, 60);

    const res = await this.db.query<{ id: string; password_hash: string | null; is_active: boolean }>(
      `SELECT id, password_hash, is_active FROM admin_users WHERE email = $1`,
      [dto.email.trim()]
    );
    const row = res.rows[0];
    if (!row || !this.cryptoService.verifyPassword(dto.password, row.password_hash)) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Invalid admin credentials' });
    }
    if (!row.is_active) {
      throw new ForbiddenException({ code: 'ADMIN_INACTIVE', message: 'Admin account is disabled' });
    }

    await this.db.query('UPDATE admin_users SET last_login_at = now() WHERE id = $1', [row.id]);
    const full = await this.loadAdminWithPermissions(row.id);
    if (!full) throw new UnauthorizedException();

    const accessToken = this.signAccessToken({
      sub: full.id,
      email: full.email,
      actorType: 'admin',
      roleCode: full.roleCode,
      permissions: full.permissions,
    });
    const refresh = await this.issueRefreshToken({
      actorType: 'admin',
      actorId: full.id,
      ip,
      userAgent,
    });

    return { accessToken, refreshToken: refresh.rawToken, admin: full };
  }

  async loadAdminWithPermissions(adminId: string) {
    const res = await this.db.query<{
      id: string;
      email: string;
      is_active: boolean;
      role_code: string;
      role_name_ar: string;
      role_name_en: string;
    }>(
      `SELECT a.id, a.email, a.is_active, r.code AS role_code, r.name_ar AS role_name_ar, r.name_en AS role_name_en
       FROM admin_users a
       JOIN admin_roles r ON r.id = a.role_id
       WHERE a.id = $1`,
      [adminId]
    );
    const admin = res.rows[0];
    if (!admin) return null;

    const permsRes = await this.db.query<{ permission_key: string }>(
      `SELECT p.permission_key
       FROM admin_permissions p
       JOIN admin_roles r ON r.id = p.role_id
       WHERE r.code = $1`,
      [admin.role_code]
    );

    return {
      id: admin.id,
      email: admin.email,
      isActive: admin.is_active,
      roleCode: admin.role_code,
      roleNameAr: admin.role_name_ar,
      roleNameEn: admin.role_name_en,
      permissions: permsRes.rows.map((p) => p.permission_key),
    };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    const deviceSignal = typeof req.headers['x-device-signal'] === 'string' ? req.headers['x-device-signal'] : undefined;
    const edgeCountry = typeof req.headers['cf-ipcountry'] === 'string' ? req.headers['cf-ipcountry'] : undefined;
    return this.authService.registerUser(dto, getClientIp(req), req.headers['user-agent'], deviceSignal, edgeCountry);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.loginUser(dto, getClientIp(req), req.headers['user-agent']);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto, @Req() req: Request) {
    return this.authService.rotateRefreshToken(dto.refreshToken, getClientIp(req), req.headers['user-agent']);
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Body() dto: RefreshDto) {
    return this.authService.revokeRefreshToken(dto.refreshToken);
  }

  @Get('admin/status')
  adminStatus() {
    return this.authService.getAdminBootstrapStatus();
  }

  @Post('admin/bootstrap')
  adminBootstrap(@Body() dto: AdminBootstrapDto, @Req() req: Request) {
    return this.authService.bootstrapFirstAdmin(dto, getClientIp(req), req.headers['user-agent']);
  }

  @Post('admin/login')
  @HttpCode(200)
  adminLogin(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.loginAdmin(dto, getClientIp(req), req.headers['user-agent']);
  }
}

@Module({
  imports: [GeoModule, LedgerModule],
  controllers: [AuthController],
  providers: [AuthService, UserAuthGuard, AdminAuthGuard, PermissionsGuard],
  exports: [AuthService, UserAuthGuard, AdminAuthGuard, PermissionsGuard],
})
export class AuthModule {}
