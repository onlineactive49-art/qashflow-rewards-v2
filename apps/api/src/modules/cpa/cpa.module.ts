import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import * as crypto from 'crypto';
import type { Request } from 'express';
import type { PoolClient } from 'pg';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { ADMIN_PERMISSIONS, convertUsdMinorToDisplay, type LanguageCode } from '@qashflow/shared';
import { CryptoService } from '../../common/crypto/crypto.module';
import { DatabaseService } from '../../common/db/database.module';
import { getClientIp } from '../../common/http/client-ip';
import { RedisService } from '../../common/redis/redis.module';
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
import { LedgerModule, LedgerService } from '../ledger/ledger.module';
import { CommissionEngineService, OrdersModule } from '../orders/orders.module';

class CreateCpaNetworkDto {
  @IsString()
  @Length(2, 48)
  slug!: string;

  @IsString()
  @Length(2, 80)
  name!: string;

  @IsIn(['api', 'sdk', 'offerwall_url', 'postback_only'])
  integrationType!: 'api' | 'sdk' | 'offerwall_url' | 'postback_only';

  @IsOptional()
  @IsString()
  @Length(2, 64)
  adapterKey?: string;

  @IsOptional()
  @IsString()
  apiUrl?: string;

  @IsString()
  @Length(4, 256)
  apiKey!: string;

  @IsString()
  @Length(8, 256)
  postbackSecret!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedPostbackIps?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  disabledCountries?: string[];

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(95)
  defaultUserSharePct?: number;

  @IsOptional()
  @IsBoolean()
  incentivePolicyVerified?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class UpdateCpaNetworkDto {
  @IsOptional()
  @IsBoolean()
  incentivePolicyVerified?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  disabledCountries?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedPostbackIps?: string[];

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(95)
  defaultUserSharePct?: number;
}

class CreateCpaOfferDto {
  @IsUUID()
  networkId!: string;

  @IsString()
  @Length(1, 128)
  externalOfferId!: string;

  @IsString()
  @Length(2, 200)
  titleAr!: string;

  @IsString()
  @Length(2, 200)
  titleEn!: string;

  @IsString()
  @Length(2, 200)
  titleFr!: string;

  @IsString()
  instructionsAr!: string;

  @IsString()
  instructionsEn!: string;

  @IsString()
  instructionsFr!: string;

  @IsString()
  @Length(2, 32)
  category!: string;

  @IsString()
  @Length(2, 32)
  platform!: string;

  @IsInt()
  @Min(2)
  grossPayoutMinor!: number;

  @IsInt()
  @Min(1)
  userRewardMinor!: number;

  @IsArray()
  @IsString({ each: true })
  allowedCountries!: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  disabledCountries?: string[];

  @IsString()
  trackingUrlTemplate!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  holdDays?: number;
}

class UpdateCpaOfferDto {
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  userRewardMinor?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedCountries?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  disabledCountries?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  holdDays?: number;
}

export interface CpaPostbackInput {
  externalConversionId: string;
  externalOfferId: string;
  userId?: string;
  clickId?: string;
  countryCode?: string;
  grossPayoutMinor: number;
  status: 'conversion' | 'pending' | 'approved' | 'chargeback' | 'reversal' | 'rejected';
  signature: string;
}

export function computeCpaPostbackHmac(
  secret: string,
  fields: {
    externalConversionId: string;
    userId: string;
    externalOfferId: string;
    grossPayoutMinor: number;
    status: string;
  }
): string {
  const canonical = `${fields.externalConversionId}:${fields.userId}:${fields.externalOfferId}:${fields.grossPayoutMinor}:${fields.status}`;
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

function normalizeCountryList(codes?: string[]): string[] {
  if (!codes) return [];
  return Array.from(
    new Set(
      codes
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c))
    )
  );
}

function normalizeIp(raw?: string): string {
  if (!raw) return '';
  const first = raw.split(',')[0].trim();
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

@Injectable()
export class CpaService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly cryptoService: CryptoService,
    private readonly geo: GeoService,
    private readonly ledger: LedgerService,
    private readonly commissions: CommissionEngineService,
    private readonly audit: AuditLogService
  ) {}

  async listNetworksAdmin() {
    const res = await this.db.query<{
      id: string;
      slug: string;
      name: string;
      integration_type: string;
      adapter_key: string;
      api_url: string | null;
      allowed_postback_ips: string[];
      disabled_countries: string[];
      default_user_share_pct: string;
      incentive_policy_verified: boolean;
      is_active: boolean;
      updated_at: Date;
    }>(
      `SELECT id, slug, name, integration_type, adapter_key, api_url,
              allowed_postback_ips, disabled_countries, default_user_share_pct,
              incentive_policy_verified, is_active, updated_at
       FROM cpa_networks ORDER BY name ASC`
    );
    return res.rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      integrationType: r.integration_type,
      adapterKey: r.adapter_key,
      apiUrl: r.api_url,
      allowedPostbackIps: r.allowed_postback_ips || [],
      disabledCountries: (r.disabled_countries || []).map((c) => c.trim()),
      defaultUserSharePct: Number(r.default_user_share_pct),
      incentivePolicyVerified: r.incentive_policy_verified,
      isActive: r.is_active,
      postbackEndpoint: `/api/v1/webhooks/cpa/${r.slug}`,
      updatedAt: r.updated_at.toISOString(),
    }));
  }

  async createNetwork(dto: CreateCpaNetworkDto, req: AuthenticatedAdminRequest) {
    const verified = dto.incentivePolicyVerified === true;
    const isActive = dto.isActive === true;
    if (isActive && !verified) {
      throw new BadRequestException({
        code: 'INCENTIVE_POLICY_VERIFICATION_REQUIRED',
        message: 'A CPA network cannot be activated until its incentive compliance policy is explicitly verified.',
      });
    }
    const cleanSlug = dto.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const apiKeyEnc = this.cryptoService.encryptSecret(dto.apiKey.trim());
    const secretEnc = this.cryptoService.encryptSecret(dto.postbackSecret.trim());
    const disabledCountries = normalizeCountryList(dto.disabledCountries);
    const allowedIps = (dto.allowedPostbackIps || []).map((ip) => ip.trim()).filter(Boolean);

    const res = await this.db.query<{ id: string }>(
      `INSERT INTO cpa_networks
         (slug, name, integration_type, adapter_key, api_url, api_key_encrypted, postback_secret_encrypted,
          allowed_postback_ips, disabled_countries, default_user_share_pct, incentive_policy_verified, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::inet[],$9,$10,$11,$12)
       RETURNING id`,
      [
        cleanSlug,
        dto.name.trim(),
        dto.integrationType,
        dto.adapterKey?.trim() || 'generic_cpa_v1',
        dto.apiUrl?.trim() || null,
        apiKeyEnc,
        secretEnc,
        allowedIps,
        disabledCountries,
        dto.defaultUserSharePct ?? 50,
        verified,
        isActive,
      ]
    );
    const id = res.rows[0].id;
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'cpa_network.created',
      resourceType: 'cpa_networks',
      resourceId: id,
      afterState: { slug: cleanSlug, name: dto.name, incentivePolicyVerified: verified, isActive },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return {
      id,
      slug: cleanSlug,
      incentivePolicyVerified: verified,
      isActive,
      postbackEndpoint: `/api/v1/webhooks/cpa/${cleanSlug}`,
    };
  }

  async updateNetwork(networkId: string, dto: UpdateCpaNetworkDto, req: AuthenticatedAdminRequest) {
    const existing = await this.db.query<{
      incentive_policy_verified: boolean;
      is_active: boolean;
      disabled_countries: string[];
    }>(`SELECT incentive_policy_verified, is_active, disabled_countries FROM cpa_networks WHERE id = $1`, [networkId]);
    if (!existing.rowCount) {
      throw new NotFoundException({ code: 'CPA_NETWORK_NOT_FOUND', message: 'CPA network not found' });
    }
    const cur = existing.rows[0];
    const nextVerified = dto.incentivePolicyVerified ?? cur.incentive_policy_verified;
    const nextActive = dto.isActive ?? cur.is_active;
    if (nextActive && !nextVerified) {
      throw new BadRequestException({
        code: 'INCENTIVE_POLICY_VERIFICATION_REQUIRED',
        message: 'Cannot activate CPA network without incentive_policy_verified=true',
      });
    }

    const updates: string[] = [];
    const params: unknown[] = [networkId];
    if (dto.incentivePolicyVerified !== undefined) {
      params.push(dto.incentivePolicyVerified);
      updates.push(`incentive_policy_verified = $${params.length}`);
    }
    if (dto.isActive !== undefined) {
      params.push(dto.isActive);
      updates.push(`is_active = $${params.length}`);
    }
    if (dto.disabledCountries !== undefined) {
      params.push(normalizeCountryList(dto.disabledCountries));
      updates.push(`disabled_countries = $${params.length}`);
    }
    if (dto.allowedPostbackIps !== undefined) {
      params.push(dto.allowedPostbackIps.map((x) => x.trim()).filter(Boolean));
      updates.push(`allowed_postback_ips = $${params.length}::inet[]`);
    }
    if (dto.defaultUserSharePct !== undefined) {
      params.push(dto.defaultUserSharePct);
      updates.push(`default_user_share_pct = $${params.length}`);
    }
    if (updates.length > 0) {
      updates.push('updated_at = now()');
      await this.db.query(`UPDATE cpa_networks SET ${updates.join(', ')} WHERE id = $1`, params);
    }

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'cpa_network.updated',
      resourceType: 'cpa_networks',
      resourceId: networkId,
      beforeState: cur,
      afterState: dto,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: networkId, incentivePolicyVerified: nextVerified, isActive: nextActive };
  }

  async createOffer(dto: CreateCpaOfferDto, req: AuthenticatedAdminRequest) {
    if (dto.userRewardMinor >= dto.grossPayoutMinor) {
      throw new BadRequestException({
        code: 'INVALID_CPA_MARGIN',
        message: 'User reward must be strictly less than gross network payout to preserve platform margin',
      });
    }
    const allowed = normalizeCountryList(dto.allowedCountries);
    if (allowed.length === 0) {
      throw new BadRequestException({ code: 'COUNTRIES_REQUIRED', message: 'At least one allowed ISO-2 country is required' });
    }
    const disabled = normalizeCountryList(dto.disabledCountries);

    const res = await this.db.query<{ id: string; platform_margin_minor: string }>(
      `INSERT INTO cpa_offers
         (network_id, external_offer_id, title_ar, title_en, title_fr,
          instructions_ar, instructions_en, instructions_fr, category, platform,
          gross_payout_minor, user_reward_minor, allowed_countries, disabled_countries,
          tracking_url_template, hold_days, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,true)
       RETURNING id, platform_margin_minor`,
      [
        dto.networkId,
        dto.externalOfferId.trim(),
        dto.titleAr.trim(),
        dto.titleEn.trim(),
        dto.titleFr.trim(),
        dto.instructionsAr.trim(),
        dto.instructionsEn.trim(),
        dto.instructionsFr.trim(),
        dto.category.trim(),
        dto.platform.trim(),
        dto.grossPayoutMinor,
        dto.userRewardMinor,
        allowed,
        disabled,
        dto.trackingUrlTemplate.trim(),
        dto.holdDays ?? 7,
      ]
    );
    const id = res.rows[0].id;
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'cpa_offer.created',
      resourceType: 'cpa_offers',
      resourceId: id,
      afterState: {
        externalOfferId: dto.externalOfferId,
        grossPayoutMinor: dto.grossPayoutMinor,
        userRewardMinor: dto.userRewardMinor,
        platformMarginMinor: Number(res.rows[0].platform_margin_minor),
      },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id, platformMarginMinor: Number(res.rows[0].platform_margin_minor) };
  }

  async updateOffer(offerId: string, dto: UpdateCpaOfferDto, req: AuthenticatedAdminRequest) {
    const existing = await this.db.query<{ gross_payout_minor: string; is_active: boolean }>(
      `SELECT gross_payout_minor, is_active FROM cpa_offers WHERE id = $1`,
      [offerId]
    );
    if (!existing.rowCount) {
      throw new NotFoundException({ code: 'CPA_OFFER_NOT_FOUND', message: 'CPA offer not found' });
    }
    if (dto.userRewardMinor !== undefined && dto.userRewardMinor >= Number(existing.rows[0].gross_payout_minor)) {
      throw new BadRequestException({ code: 'INVALID_CPA_MARGIN', message: 'userRewardMinor must be < grossPayoutMinor' });
    }
    const updates: string[] = [];
    const params: unknown[] = [offerId];
    if (dto.isActive !== undefined) {
      params.push(dto.isActive);
      updates.push(`is_active = $${params.length}`);
    }
    if (dto.userRewardMinor !== undefined) {
      params.push(dto.userRewardMinor);
      updates.push(`user_reward_minor = $${params.length}`);
    }
    if (dto.allowedCountries !== undefined) {
      params.push(normalizeCountryList(dto.allowedCountries));
      updates.push(`allowed_countries = $${params.length}`);
    }
    if (dto.disabledCountries !== undefined) {
      params.push(normalizeCountryList(dto.disabledCountries));
      updates.push(`disabled_countries = $${params.length}`);
    }
    if (dto.holdDays !== undefined) {
      params.push(dto.holdDays);
      updates.push(`hold_days = $${params.length}`);
    }
    if (updates.length > 0) {
      updates.push('updated_at = now()');
      await this.db.query(`UPDATE cpa_offers SET ${updates.join(', ')} WHERE id = $1`, params);
    }
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'cpa_offer.updated',
      resourceType: 'cpa_offers',
      resourceId: offerId,
      afterState: dto,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: offerId, updated: true };
  }

  async listOffersAdmin() {
    const res = await this.db.query<{
      id: string;
      network_id: string;
      network_name: string;
      network_slug: string;
      external_offer_id: string;
      title_ar: string;
      title_en: string;
      category: string;
      platform: string;
      gross_payout_minor: string;
      user_reward_minor: string;
      platform_margin_minor: string;
      allowed_countries: string[];
      disabled_countries: string[];
      hold_days: number;
      is_active: boolean;
    }>(
      `SELECT o.*, n.name AS network_name, n.slug AS network_slug
       FROM cpa_offers o
       JOIN cpa_networks n ON n.id = o.network_id
       ORDER BY o.updated_at DESC`
    );
    return res.rows.map((r) => ({
      id: r.id,
      networkId: r.network_id,
      networkName: r.network_name,
      networkSlug: r.network_slug,
      externalOfferId: r.external_offer_id,
      titleAr: r.title_ar,
      titleEn: r.title_en,
      category: r.category,
      platform: r.platform,
      grossPayoutMinor: Number(r.gross_payout_minor),
      userRewardMinor: Number(r.user_reward_minor),
      platformMarginMinor: Number(r.platform_margin_minor),
      allowedCountries: (r.allowed_countries || []).map((c) => c.trim()),
      disabledCountries: (r.disabled_countries || []).map((c) => c.trim()),
      holdDays: r.hold_days,
      isActive: r.is_active,
    }));
  }

  async listOffersForUser(userId: string) {
    const profRes = await this.db.query<{
      country_code: string;
      preferred_currency_code: string;
      language_code: string;
    }>(`SELECT country_code, preferred_currency_code, language_code FROM user_profiles WHERE user_id = $1`, [userId]);
    const prof = profRes.rows[0];
    if (!prof) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User profile not found' });

    const countryCode = prof.country_code.trim().toUpperCase();
    const lang = (prof.language_code.trim() as LanguageCode) || 'ar';
    const country = await this.geo.getCountryOrThrow(countryCode);
    const curr = await this.geo.getCurrencyOrDefault(prof.preferred_currency_code.trim());

    if (!country.cpaEnabled) {
      return { cpaEnabledInCountry: false, countryCode, currencyCode: curr.code, offers: [] };
    }

    const res = await this.db.query<{
      id: string;
      network_name: string;
      external_offer_id: string;
      title_ar: string;
      title_en: string;
      title_fr: string;
      instructions_ar: string;
      instructions_en: string;
      instructions_fr: string;
      category: string;
      platform: string;
      user_reward_minor: string;
      hold_days: number;
    }>(
      `SELECT o.id, n.name AS network_name, o.external_offer_id,
              o.title_ar, o.title_en, o.title_fr,
              o.instructions_ar, o.instructions_en, o.instructions_fr,
              o.category, o.platform, o.user_reward_minor, o.hold_days
       FROM cpa_offers o
       JOIN cpa_networks n ON n.id = o.network_id
       WHERE n.is_active = true
         AND n.incentive_policy_verified = true
         AND NOT ($1::char(2) = ANY(n.disabled_countries))
         AND o.is_active = true
         AND $1::char(2) = ANY(o.allowed_countries)
         AND NOT ($1::char(2) = ANY(o.disabled_countries))
       ORDER BY o.user_reward_minor DESC`,
      [countryCode]
    );

    return {
      cpaEnabledInCountry: true,
      countryCode,
      currencyCode: curr.code,
      offers: res.rows.map((r) => {
        const rewardMinor = Number(r.user_reward_minor);
        return {
          id: r.id,
          networkName: r.network_name,
          externalOfferId: r.external_offer_id,
          titleAr: r.title_ar,
          titleEn: r.title_en,
          titleFr: r.title_fr,
          instructionsAr: r.instructions_ar,
          instructionsEn: r.instructions_en,
          instructionsFr: r.instructions_fr,
          category: r.category,
          platform: r.platform,
          userRewardMinor: rewardMinor,
          userRewardFormatted: convertUsdMinorToDisplay(rewardMinor, curr, lang).formatted,
          holdDays: r.hold_days,
        };
      }),
    };
  }

  async startOfferForUser(userId: string, offerId: string) {
    const profRes = await this.db.query<{ country_code: string }>(
      `SELECT country_code FROM user_profiles WHERE user_id = $1`,
      [userId]
    );
    const countryCode = profRes.rows[0]?.country_code.trim().toUpperCase() || 'TN';
    const country = await this.geo.getCountryOrThrow(countryCode);
    if (!country.cpaEnabled) {
      throw new ForbiddenException({ code: 'CPA_DISABLED_IN_COUNTRY', message: `CPA offers are disabled in ${countryCode}` });
    }

    const res = await this.db.query<{
      id: string;
      network_id: string;
      external_offer_id: string;
      tracking_url_template: string;
      hold_days: number;
    }>(
      `SELECT o.id, o.network_id, o.external_offer_id, o.tracking_url_template, o.hold_days
       FROM cpa_offers o
       JOIN cpa_networks n ON n.id = o.network_id
       WHERE o.id = $1
         AND n.is_active = true
         AND n.incentive_policy_verified = true
         AND NOT ($2::char(2) = ANY(n.disabled_countries))
         AND o.is_active = true
         AND $2::char(2) = ANY(o.allowed_countries)
         AND NOT ($2::char(2) = ANY(o.disabled_countries))`,
      [offerId, countryCode]
    );
    const offer = res.rows[0];
    if (!offer) {
      throw new NotFoundException({ code: 'OFFER_NOT_AVAILABLE', message: 'Offer is unavailable in your country' });
    }

    const clickId = `clk_${crypto.randomBytes(12).toString('hex')}`;
    await this.redis.setJson(
      `cpa:click:${clickId}`,
      { userId, offerId: offer.id, networkId: offer.network_id, countryCode, createdAt: new Date().toISOString() },
      7 * 24 * 3600
    );

    const trackingUrl = offer.tracking_url_template
      .replace(/\{click_id\}/g, encodeURIComponent(clickId))
      .replace(/\{user_id\}/g, encodeURIComponent(userId))
      .replace(/\{offer_id\}/g, encodeURIComponent(offer.external_offer_id))
      .replace(/\{country\}/g, encodeURIComponent(countryCode));

    return { clickId, offerId: offer.id, trackingUrl, holdDays: offer.hold_days };
  }

  async listUserConversions(userId: string) {
    const res = await this.db.query<{
      id: string;
      external_conversion_id: string;
      user_reward_minor: string;
      status: string;
      hold_until: Date | null;
      created_at: Date;
      offer_title_ar: string;
      offer_title_en: string;
      network_name: string;
    }>(
      `SELECT c.id, c.external_conversion_id, c.user_reward_minor, c.status, c.hold_until, c.created_at,
              o.title_ar AS offer_title_ar, o.title_en AS offer_title_en, n.name AS network_name
       FROM cpa_conversions c
       JOIN cpa_offers o ON o.id = c.offer_id
       JOIN cpa_networks n ON n.id = c.network_id
       WHERE c.user_id = $1
       ORDER BY c.created_at DESC
       LIMIT 100`,
      [userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      externalConversionId: r.external_conversion_id,
      offerTitleAr: r.offer_title_ar,
      offerTitleEn: r.offer_title_en,
      networkName: r.network_name,
      userRewardMinor: Number(r.user_reward_minor),
      status: r.status,
      holdUntil: r.hold_until?.toISOString() || null,
      createdAt: r.created_at.toISOString(),
    }));
  }

  /**
   * Core S2S CPA Postback Processor:
   * - Verifies IP Allowlist + Constant-Time HMAC-SHA256 Signature
   * - Persists every event in `webhooks` audit table
   * - Prevents duplicate crediting via UNIQUE(network_id, external_conversion_id)
   * - Posts Pending Double-Entry User Reward + 3-Level Sales Referrals from platform_margin_minor
   * - Executes Atomic Chargeback Reversals when status is 'chargeback' or 'reversal'
   */
  async handlePostback(
    networkSlug: string,
    input: CpaPostbackInput,
    reqMeta: { ip: string; headers: Record<string, unknown>; rawPayload: Record<string, unknown> }
  ) {
    const netRes = await this.db.query<{
      id: string;
      slug: string;
      postback_secret_encrypted: string;
      allowed_postback_ips: string[];
      default_user_share_pct: string;
      incentive_policy_verified: boolean;
      is_active: boolean;
    }>(
      `SELECT id, slug, postback_secret_encrypted, allowed_postback_ips, default_user_share_pct,
              incentive_policy_verified, is_active
       FROM cpa_networks WHERE slug = $1`,
      [networkSlug.trim().toLowerCase()]
    );
    const network = netRes.rows[0];
    if (!network) {
      throw new NotFoundException({ code: 'CPA_NETWORK_NOT_FOUND', message: 'Unknown CPA network slug' });
    }

    const callerIp = normalizeIp(reqMeta.ip);
    const allowlist = (network.allowed_postback_ips || []).map((ip) => ip.split('/')[0].trim());
    if (allowlist.length > 0 && !allowlist.includes(callerIp)) {
      await this.recordWebhookRow({
        providerCode: network.slug,
        externalEventId: `${input.externalConversionId}:${input.status}:ip_block_${Date.now()}`,
        signatureValid: false,
        headers: reqMeta.headers,
        payload: reqMeta.rawPayload,
        status: 'failed',
        error: `IP ${callerIp} not in allowlist`,
      });
      throw new ForbiddenException({ code: 'POSTBACK_IP_NOT_ALLOWED', message: `Postback IP ${callerIp} is not allowlisted` });
    }

    // Resolve clickId if userId was omitted
    let resolvedUserId = input.userId?.trim() || '';
    let resolvedCountry = input.countryCode?.trim().toUpperCase() || '';
    if (input.clickId) {
      const click = await this.redis.getJson<{ userId: string; countryCode: string }>(`cpa:click:${input.clickId}`);
      if (click) {
        if (!resolvedUserId) resolvedUserId = click.userId;
        if (!resolvedCountry) resolvedCountry = click.countryCode;
      }
    }

    const secret = this.cryptoService.decryptSecret(network.postback_secret_encrypted);
    const expectedHmac = computeCpaPostbackHmac(secret, {
      externalConversionId: input.externalConversionId,
      userId: resolvedUserId,
      externalOfferId: input.externalOfferId,
      grossPayoutMinor: Number(input.grossPayoutMinor),
      status: input.status,
    });

    const providedBuf = Buffer.from((input.signature || '').trim(), 'utf8');
    const expectedBuf = Buffer.from(expectedHmac, 'utf8');
    const sigValid =
      providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);

    if (!sigValid) {
      await this.recordWebhookRow({
        providerCode: network.slug,
        externalEventId: `${input.externalConversionId}:${input.status}:bad_sig_${Date.now()}`,
        signatureValid: false,
        headers: reqMeta.headers,
        payload: reqMeta.rawPayload,
        status: 'failed',
        error: 'Invalid HMAC-SHA256 signature',
      });
      throw new UnauthorizedException({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Postback HMAC-SHA256 signature verification failed',
      });
    }

    // Record verified webhook event (idempotent on provider_code + external_event_id)
    const eventId = `${input.externalConversionId}:${input.status}`;
    await this.recordWebhookRow({
      providerCode: network.slug,
      externalEventId: eventId,
      signatureValid: true,
      headers: reqMeta.headers,
      payload: reqMeta.rawPayload,
      status: 'received',
    });

    // Chargeback / Reversal path
    if (input.status === 'chargeback' || input.status === 'reversal' || input.status === 'rejected') {
      const convRes = await this.db.query<{ id: string }>(
        `SELECT id FROM cpa_conversions WHERE network_id = $1 AND external_conversion_id = $2`,
        [network.id, input.externalConversionId]
      );
      if (!convRes.rowCount) {
        await this.markWebhookStatus(network.slug, eventId, 'ignored', 'Conversion not found for chargeback');
        return { processed: false, status: 'ignored', reason: 'CONVERSION_NOT_FOUND' };
      }
      const rev = await this.chargebackConversion(convRes.rows[0].id, {
        actorType: 'webhook',
        reason: `Network ${network.slug} ${input.status} postback`,
      });
      await this.markWebhookStatus(network.slug, eventId, 'processed');
      return { processed: true, action: 'chargeback', ...rev };
    }

    // New Conversion path
    const outcome = await this.db.withTransaction(async (client) => {
      // Dedup check on (network_id, external_conversion_id)
      const dup = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM cpa_conversions WHERE network_id = $1 AND external_conversion_id = $2 FOR UPDATE`,
        [network.id, input.externalConversionId]
      );
      if (dup.rowCount && dup.rowCount > 0) {
        return { duplicate: true, conversionId: dup.rows[0].id, status: dup.rows[0].status };
      }

      const offerRes = await client.query<{
        id: string;
        gross_payout_minor: string;
        user_reward_minor: string;
        hold_days: number;
      }>(
        `SELECT id, gross_payout_minor, user_reward_minor, hold_days
         FROM cpa_offers WHERE network_id = $1 AND external_offer_id = $2`,
        [network.id, input.externalOfferId]
      );
      const offer = offerRes.rows[0];
      if (!offer) {
        throw new NotFoundException({ code: 'CPA_OFFER_NOT_FOUND', message: 'Offer not mapped for network' });
      }

      const userRes = await client.query<{ id: string; status: string; country_code: string }>(
        `SELECT u.id, u.status, p.country_code
         FROM users u JOIN user_profiles p ON p.user_id = u.id
         WHERE u.id = $1`,
        [resolvedUserId]
      );
      const user = userRes.rows[0];
      if (!user) {
        throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'Target user for postback not found' });
      }
      // Never credit suspended / banned accounts (the network event is still logged in `webhooks`)
      if (user.status !== 'active') {
        return { duplicate: false, ignored: true, reason: `USER_${user.status.toUpperCase()}`, conversionId: null, status: 'ignored' };
      }
      const countryCode = resolvedCountry || user.country_code.trim().toUpperCase();

      const grossMinor = Number(input.grossPayoutMinor) || Number(offer.gross_payout_minor);
      // Use configured offer reward, strictly capped below gross payout so margin > 0
      const shareLimit = Math.floor((grossMinor * Number(network.default_user_share_pct)) / 100);
      const userRewardMinor = Math.min(Number(offer.user_reward_minor), Math.max(1, grossMinor - 1), Math.max(1, shareLimit));
      const platformMarginMinor = grossMinor - userRewardMinor;

      await this.ledger.ensureUserWalletAndAccounts(client, user.id);
      const pendingTx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `cpa_conv:${network.id}:${input.externalConversionId}`,
        scope: 'cpa:postback_pending',
        userId: user.id,
        txType: 'cpa_reward',
        status: 'pending',
        referenceType: 'cpa_conversion',
        description: `Pending CPA offer reward (${network.slug} #${input.externalConversionId})`,
        metadata: { networkSlug: network.slug, externalOfferId: input.externalOfferId, grossMinor },
        lines: [
          { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'debit', amountMinor: userRewardMinor },
          { accountCode: this.ledger.userAccountCode(user.id, 'PENDING'), direction: 'credit', amountMinor: userRewardMinor },
        ],
      });

      const ins = await client.query<{ id: string }>(
        `INSERT INTO cpa_conversions
           (network_id, offer_id, user_id, external_conversion_id, click_id, country_code,
            gross_payout_minor, user_reward_minor, platform_margin_minor, status, hold_until, pending_tx_id, raw_payload)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',now() + ($10 || ' days')::interval,$11,$12::jsonb)
         RETURNING id`,
        [
          network.id,
          offer.id,
          user.id,
          input.externalConversionId,
          input.clickId || null,
          countryCode,
          grossMinor,
          userRewardMinor,
          platformMarginMinor,
          String(offer.hold_days ?? 7),
          pendingTx.transactionId,
          JSON.stringify(reqMeta.rawPayload),
        ]
      );
      const conversionId = ins.rows[0].id;

      // 3-level referral commissions strictly out of platform_margin_minor (capped <= maxMarginAllocationPct)
      const refPostings = await this.postCpaReferralCommissions(client, {
        conversionId,
        sourceUserId: user.id,
        platformMarginMinor,
        networkSlug: network.slug,
      });

      return {
        duplicate: false,
        conversionId,
        status: 'pending',
        userRewardMinor,
        platformMarginMinor,
        referralCommissions: refPostings,
      };
    });

    if ('ignored' in outcome && outcome.ignored) {
      await this.markWebhookStatus(network.slug, eventId, 'ignored', outcome.reason);
      return { processed: false, ...outcome };
    }
    await this.markWebhookStatus(network.slug, eventId, outcome.duplicate ? 'ignored' : 'processed');
    return { processed: true, ...outcome };
  }

  private async postCpaReferralCommissions(
    client: PoolClient,
    params: { conversionId: string; sourceUserId: string; platformMarginMinor: number; networkSlug: string }
  ) {
    const settings = await this.commissions.getSettings(client);
    if (!settings.enabled || params.platformMarginMinor <= 0 || settings.maxLevels <= 0) return [];

    let capMinor = Math.floor((params.platformMarginMinor * settings.maxMarginAllocationPct) / 100);
    const uplines = await client.query<{ ancestor_user_id: string; level: number }>(
      `SELECT r.ancestor_user_id, r.level
       FROM referrals r
       JOIN users u ON u.id = r.ancestor_user_id
       WHERE r.descendant_user_id = $1 AND r.level <= $2 AND u.status = 'active'
       ORDER BY r.level ASC`,
      [params.sourceUserId, Math.min(3, settings.maxLevels)]
    );

    const results: Array<{ beneficiaryUserId: string; level: number; amountMinor: number }> = [];
    for (const up of uplines.rows) {
      const ratePct =
        up.level === 1 ? settings.level1Pct : up.level === 2 ? settings.level2Pct : settings.level3Pct;
      if (ratePct <= 0 || capMinor <= 0) continue;
      const amt = Math.min(Math.floor((params.platformMarginMinor * ratePct) / 100), capMinor);
      if (amt <= 0) continue;
      capMinor -= amt;

      await this.ledger.ensureUserWalletAndAccounts(client, up.ancestor_user_id);
      const tx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `cpa_ref:${params.conversionId}:L${up.level}:${up.ancestor_user_id}`,
        scope: 'cpa:referral_pending',
        userId: up.ancestor_user_id,
        txType: 'referral_commission',
        status: 'pending',
        referenceType: 'cpa_conversion',
        referenceId: params.conversionId,
        description: `Level ${up.level} CPA referral commission (${params.networkSlug})`,
        lines: [
          { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'debit', amountMinor: amt },
          { accountCode: this.ledger.userAccountCode(up.ancestor_user_id, 'PENDING'), direction: 'credit', amountMinor: amt },
        ],
      });

      await client.query(
        `INSERT INTO referral_commissions
           (beneficiary_user_id, source_user_id, level, source_event_type, source_event_id,
            eligible_margin_minor, commission_rate_pct, amount_minor, currency_code, status, pending_tx_id)
         VALUES ($1,$2,$3,'cpa_conversion',$4,$5,$6,$7,'USD','pending',$8)
         ON CONFLICT (source_event_type, source_event_id, beneficiary_user_id, level) DO NOTHING`,
        [
          up.ancestor_user_id,
          params.sourceUserId,
          up.level,
          params.conversionId,
          params.platformMarginMinor,
          ratePct,
          amt,
          tx.transactionId,
        ]
      );
      results.push({ beneficiaryUserId: up.ancestor_user_id, level: up.level, amountMinor: amt });
    }
    return results;
  }

  async approveConversion(
    conversionId: string,
    adminId: string,
    opts?: { forceNow?: boolean; ip?: string; userAgent?: string }
  ) {
    const forceNow = opts?.forceNow ?? true;
    const result = await this.db.withTransaction(async (client) => {
      const cRes = await client.query<{
        id: string;
        user_id: string;
        user_reward_minor: string;
        status: string;
        hold_until: Date | null;
      }>(`SELECT id, user_id, user_reward_minor, status, hold_until FROM cpa_conversions WHERE id = $1 FOR UPDATE`, [
        conversionId,
      ]);
      const conv = cRes.rows[0];
      if (!conv) throw new NotFoundException({ code: 'CONVERSION_NOT_FOUND', message: 'Conversion not found' });
      if (conv.status !== 'pending') {
        throw new ConflictException({ code: 'CONVERSION_NOT_PENDING', message: `Conversion status is ${conv.status}` });
      }
      if (!forceNow && conv.hold_until && conv.hold_until.getTime() > Date.now()) {
        throw new BadRequestException({ code: 'CONVERSION_STILL_ON_HOLD', message: 'Conversion hold period has not expired' });
      }

      const amt = Number(conv.user_reward_minor);
      await this.ledger.ensureUserWalletAndAccounts(client, conv.user_id);
      const tx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `cpa_appr:${conv.id}`,
        scope: 'cpa:approve_conversion',
        userId: conv.user_id,
        txType: 'cpa_approved',
        status: 'posted',
        referenceType: 'cpa_conversion',
        referenceId: conv.id,
        description: `Approved CPA reward moved to Available balance`,
        lines: [
          { accountCode: this.ledger.userAccountCode(conv.user_id, 'PENDING'), direction: 'debit', amountMinor: amt },
          { accountCode: this.ledger.userAccountCode(conv.user_id, 'AVAILABLE'), direction: 'credit', amountMinor: amt },
        ],
      });

      await client.query(
        `UPDATE cpa_conversions SET status = 'approved', approved_tx_id = $2, updated_at = now() WHERE id = $1`,
        [conv.id, tx.transactionId]
      );

      // Clear all associated Pending L1/L2/L3 referral commissions
      const refs = await client.query<{ id: string; beneficiary_user_id: string; amount_minor: string; level: number }>(
        `SELECT id, beneficiary_user_id, amount_minor, level
         FROM referral_commissions
         WHERE source_event_type = 'cpa_conversion' AND source_event_id = $1 AND status = 'pending'
         FOR UPDATE`,
        [conv.id]
      );
      let clearedReferralsMinor = 0;
      for (const r of refs.rows) {
        const rAmt = Number(r.amount_minor);
        await this.ledger.ensureUserWalletAndAccounts(client, r.beneficiary_user_id);
        const rTx = await this.ledger.postBalancedTransaction(client, {
          idempotencyKey: `clear_cpa_ref:${r.id}`,
          scope: 'cpa:clear_referral',
          userId: r.beneficiary_user_id,
          txType: 'commission_cleared',
          status: 'posted',
          referenceType: 'cpa_conversion',
          referenceId: conv.id,
          description: `Cleared Level ${r.level} CPA referral commission`,
          lines: [
            { accountCode: this.ledger.userAccountCode(r.beneficiary_user_id, 'PENDING'), direction: 'debit', amountMinor: rAmt },
            { accountCode: this.ledger.userAccountCode(r.beneficiary_user_id, 'AVAILABLE'), direction: 'credit', amountMinor: rAmt },
          ],
        });
        await client.query(
          `UPDATE referral_commissions SET status = 'available', cleared_tx_id = $2 WHERE id = $1`,
          [r.id, rTx.transactionId]
        );
        clearedReferralsMinor += rAmt;
      }

      return { conversionId: conv.id, status: 'approved', userRewardMinor: amt, clearedReferralsMinor };
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: adminId,
      action: 'cpa_conversion.approved',
      resourceType: 'cpa_conversions',
      resourceId: conversionId,
      afterState: result,
      ip: opts?.ip,
      userAgent: opts?.userAgent,
    });
    return result;
  }

  async approveAllDueConversions(adminId: string, opts?: { ip?: string; userAgent?: string }) {
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM cpa_conversions WHERE status = 'pending' AND (hold_until IS NULL OR hold_until <= now())`
    );
    const results = [];
    for (const row of due.rows) {
      results.push(await this.approveConversion(row.id, adminId, { ...opts, forceNow: false }));
    }
    return { conversionsApproved: results.length, details: results };
  }

  /**
   * Executes Atomic Chargeback Reversal for a Pending or Approved CPA Conversion,
   * reverses associated referral commissions, and logs a Fraud Flag for Risk review.
   */
  async chargebackConversion(
    conversionId: string,
    opts: { actorType: 'admin' | 'webhook'; adminId?: string; reason: string; ip?: string; userAgent?: string }
  ) {
    const outcome = await this.db.withTransaction(async (client) => {
      const cRes = await client.query<{
        id: string;
        user_id: string;
        user_reward_minor: string;
        status: string;
      }>(`SELECT id, user_id, user_reward_minor, status FROM cpa_conversions WHERE id = $1 FOR UPDATE`, [conversionId]);
      const conv = cRes.rows[0];
      if (!conv) throw new NotFoundException({ code: 'CONVERSION_NOT_FOUND', message: 'Conversion not found' });
      if (conv.status === 'chargeback' || conv.status === 'rejected') {
        return { conversionId: conv.id, status: conv.status, alreadyReversed: true, reversedMinor: 0 };
      }

      const amt = Number(conv.user_reward_minor);
      await this.ledger.ensureUserWalletAndAccounts(client, conv.user_id);

      let chargebackTxId: string | null = null;
      let reversedMinor = 0;

      if (conv.status === 'pending') {
        const tx = await this.ledger.postBalancedTransaction(client, {
          idempotencyKey: `cpa_cb_pend:${conv.id}`,
          scope: 'cpa:chargeback_pending',
          userId: conv.user_id,
          txType: 'cpa_chargeback',
          status: 'reversed',
          referenceType: 'cpa_conversion',
          referenceId: conv.id,
          description: `CPA chargeback reversal (${opts.reason})`,
          lines: [
            { accountCode: this.ledger.userAccountCode(conv.user_id, 'PENDING'), direction: 'debit', amountMinor: amt },
            { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'credit', amountMinor: amt },
          ],
        });
        chargebackTxId = tx.transactionId;
        reversedMinor = amt;
      } else if (conv.status === 'approved') {
        // Post-approval chargeback: claw back up to available balance (never drive available < 0)
        const availRes = await client.query<{ available_balance_minor: string }>(
          `SELECT available_balance_minor FROM wallets WHERE user_id = $1 AND currency_code = 'USD' FOR UPDATE`,
          [conv.user_id]
        );
        const avail = Number(availRes.rows[0]?.available_balance_minor || 0);
        const clawback = Math.min(avail, amt);
        if (clawback > 0) {
          const tx = await this.ledger.postBalancedTransaction(client, {
            idempotencyKey: `cpa_cb_avail:${conv.id}`,
            scope: 'cpa:chargeback_available',
            userId: conv.user_id,
            txType: 'cpa_chargeback',
            status: 'reversed',
            referenceType: 'cpa_conversion',
            referenceId: conv.id,
            description: `Post-approval CPA chargeback clawback (${opts.reason})`,
            lines: [
              { accountCode: this.ledger.userAccountCode(conv.user_id, 'AVAILABLE'), direction: 'debit', amountMinor: clawback },
              { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'credit', amountMinor: clawback },
            ],
          });
          chargebackTxId = tx.transactionId;
          reversedMinor = clawback;
        }
      }

      if (reversedMinor > 0) {
        await client.query(
          `UPDATE wallets SET reversed_balance_minor = reversed_balance_minor + $2, updated_at = now()
           WHERE user_id = $1 AND currency_code = 'USD'`,
          [conv.user_id, reversedMinor]
        );
      }

      await client.query(
        `UPDATE cpa_conversions SET status = 'chargeback', chargeback_tx_id = $2, updated_at = now() WHERE id = $1`,
        [conv.id, chargebackTxId]
      );

      // Reverse any pending referral commissions tied to this CPA conversion
      const refs = await client.query<{ id: string; beneficiary_user_id: string; amount_minor: string; level: number }>(
        `SELECT id, beneficiary_user_id, amount_minor, level
         FROM referral_commissions
         WHERE source_event_type = 'cpa_conversion' AND source_event_id = $1 AND status = 'pending'
         FOR UPDATE`,
        [conv.id]
      );
      let reversedReferralsMinor = 0;
      for (const r of refs.rows) {
        const rAmt = Number(r.amount_minor);
        await this.ledger.ensureUserWalletAndAccounts(client, r.beneficiary_user_id);
        const rTx = await this.ledger.postBalancedTransaction(client, {
          idempotencyKey: `cpa_cb_ref:${r.id}`,
          scope: 'cpa:chargeback_referral',
          userId: r.beneficiary_user_id,
          txType: 'commission_reversal',
          status: 'reversed',
          referenceType: 'cpa_conversion',
          referenceId: conv.id,
          description: `Reversed Level ${r.level} CPA referral commission (chargeback)`,
          lines: [
            { accountCode: this.ledger.userAccountCode(r.beneficiary_user_id, 'PENDING'), direction: 'debit', amountMinor: rAmt },
            { accountCode: 'SYS:COMMISSION_EXPENSE:USD', direction: 'credit', amountMinor: rAmt },
          ],
        });
        await client.query(
          `UPDATE wallets SET reversed_balance_minor = reversed_balance_minor + $2, updated_at = now()
           WHERE user_id = $1 AND currency_code = 'USD'`,
          [r.beneficiary_user_id, rAmt]
        );
        await client.query(
          `UPDATE referral_commissions SET status = 'reversed', reversal_tx_id = $2 WHERE id = $1`,
          [r.id, rTx.transactionId]
        );
        reversedReferralsMinor += rAmt;
      }

      // Log Fraud Signal & bump user risk_score
      await client.query(
        `INSERT INTO fraud_flags (user_id, entity_type, entity_id, rule_code, severity, score_delta, signals)
         VALUES ($1, 'cpa_conversion', $2, 'CPA_CHARGEBACK_SIGNAL', 'high', 30, $3::jsonb)`,
        [conv.user_id, conv.id, JSON.stringify({ previousStatus: conv.status, reason: opts.reason, reversedMinor })]
      );
      await client.query(
        `UPDATE users SET risk_score = LEAST(100, risk_score + 30), updated_at = now() WHERE id = $1`,
        [conv.user_id]
      );

      return {
        conversionId: conv.id,
        status: 'chargeback',
        previousStatus: conv.status,
        reversedMinor,
        reversedReferralsMinor,
      };
    });

    await this.audit.record({
      actorType: opts.actorType,
      actorId: opts.adminId || null,
      action: 'cpa_conversion.chargeback',
      resourceType: 'cpa_conversions',
      resourceId: conversionId,
      afterState: outcome,
      ip: opts.ip,
      userAgent: opts.userAgent,
    });
    return outcome;
  }

  async listConversionsAdmin(status?: string) {
    const params: unknown[] = [];
    let where = '';
    if (status && status !== 'all') {
      params.push(status);
      where = 'WHERE c.status = $1';
    }
    const res = await this.db.query<{
      id: string;
      external_conversion_id: string;
      country_code: string;
      gross_payout_minor: string;
      user_reward_minor: string;
      platform_margin_minor: string;
      status: string;
      hold_until: Date | null;
      created_at: Date;
      user_email: string;
      network_name: string;
      offer_title_ar: string;
    }>(
      `SELECT c.*, u.email AS user_email, n.name AS network_name, o.title_ar AS offer_title_ar
       FROM cpa_conversions c
       JOIN users u ON u.id = c.user_id
       JOIN cpa_networks n ON n.id = c.network_id
       JOIN cpa_offers o ON o.id = c.offer_id
       ${where}
       ORDER BY c.created_at DESC
       LIMIT 100`,
      params
    );
    return res.rows.map((r) => ({
      id: r.id,
      externalConversionId: r.external_conversion_id,
      userEmail: r.user_email,
      networkName: r.network_name,
      offerTitleAr: r.offer_title_ar,
      countryCode: r.country_code.trim(),
      grossPayoutMinor: Number(r.gross_payout_minor),
      userRewardMinor: Number(r.user_reward_minor),
      platformMarginMinor: Number(r.platform_margin_minor),
      status: r.status,
      holdUntil: r.hold_until?.toISOString() || null,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async listRecentWebhooks() {
    const res = await this.db.query<{
      id: string;
      source_type: string;
      provider_code: string;
      external_event_id: string;
      signature_valid: boolean;
      processing_status: string;
      last_error: string | null;
      received_at: Date;
    }>(
      `SELECT id, source_type, provider_code, external_event_id, signature_valid, processing_status, last_error, received_at
       FROM webhooks ORDER BY received_at DESC LIMIT 50`
    );
    return res.rows.map((r) => ({
      id: r.id,
      sourceType: r.source_type,
      providerCode: r.provider_code,
      externalEventId: r.external_event_id,
      signatureValid: r.signature_valid,
      processingStatus: r.processing_status,
      lastError: r.last_error,
      receivedAt: r.received_at.toISOString(),
    }));
  }

  private async recordWebhookRow(params: {
    providerCode: string;
    externalEventId: string;
    signatureValid: boolean;
    headers: Record<string, unknown>;
    payload: Record<string, unknown>;
    status: 'received' | 'processed' | 'ignored' | 'failed';
    error?: string;
  }) {
    await this.db.query(
      `INSERT INTO webhooks
         (source_type, provider_code, external_event_id, signature_valid, headers, payload, processing_status, attempts, last_error)
       VALUES ('cpa_postback',$1,$2,$3,$4::jsonb,$5::jsonb,$6,1,$7)
       ON CONFLICT (provider_code, external_event_id) DO UPDATE SET
         attempts = webhooks.attempts + 1,
         last_error = COALESCE(EXCLUDED.last_error, webhooks.last_error)`,
      [
        params.providerCode,
        params.externalEventId,
        params.signatureValid,
        JSON.stringify(params.headers),
        JSON.stringify(params.payload),
        params.status,
        params.error || null,
      ]
    );
  }

  private async markWebhookStatus(
    providerCode: string,
    externalEventId: string,
    status: 'processed' | 'ignored' | 'failed',
    error?: string
  ) {
    await this.db.query(
      `UPDATE webhooks SET processing_status = $3, last_error = $4, processed_at = now()
       WHERE provider_code = $1 AND external_event_id = $2`,
      [providerCode, externalEventId, status, error || null]
    );
  }
}

@Controller('cpa')
@UseGuards(UserAuthGuard)
export class UserCpaController {
  constructor(private readonly cpa: CpaService) {}

  @Get('offers')
  listOffers(@Req() req: AuthenticatedUserRequest) {
    return this.cpa.listOffersForUser(req.authUser.userId);
  }

  @Post('offers/:offerId/start')
  startOffer(@Req() req: AuthenticatedUserRequest, @Param('offerId') offerId: string) {
    return this.cpa.startOfferForUser(req.authUser.userId, offerId);
  }

  @Get('conversions')
  listMyConversions(@Req() req: AuthenticatedUserRequest) {
    return this.cpa.listUserConversions(req.authUser.userId);
  }
}

@Controller('webhooks/cpa')
export class CpaWebhooksController {
  constructor(private readonly cpa: CpaService) {}

  @Post(':networkSlug')
  @HttpCode(200)
  receivePost(
    @Param('networkSlug') networkSlug: string,
    @Body() body: Record<string, unknown>,
    @Headers('x-cpa-signature') sigHeader: string | undefined,
    @Req() req: Request
  ) {
    return this.cpa.handlePostback(
      networkSlug,
      {
        externalConversionId: String(body.externalConversionId || body.conversion_id || ''),
        externalOfferId: String(body.externalOfferId || body.offer_id || ''),
        userId: body.userId ? String(body.userId) : body.user_id ? String(body.user_id) : undefined,
        clickId: body.clickId ? String(body.clickId) : body.click_id ? String(body.click_id) : undefined,
        countryCode: body.countryCode ? String(body.countryCode) : body.country ? String(body.country) : undefined,
        grossPayoutMinor: Number(body.grossPayoutMinor ?? body.payout_minor ?? 0),
        status: (String(body.status || 'conversion') as CpaPostbackInput['status']),
        signature: String(sigHeader || body.signature || body.sig || ''),
      },
      {
        ip: getClientIp(req),
        headers: { 'x-cpa-signature': sigHeader ? 'present' : 'absent', 'user-agent': req.headers['user-agent'] },
        rawPayload: body,
      }
    );
  }

  @Get(':networkSlug')
  receiveGet(
    @Param('networkSlug') networkSlug: string,
    @Query() query: Record<string, string>,
    @Headers('x-cpa-signature') sigHeader: string | undefined,
    @Req() req: Request
  ) {
    return this.cpa.handlePostback(
      networkSlug,
      {
        externalConversionId: String(query.conversion_id || query.externalConversionId || ''),
        externalOfferId: String(query.offer_id || query.externalOfferId || ''),
        userId: query.user_id || query.userId,
        clickId: query.click_id || query.clickId,
        countryCode: query.country || query.countryCode,
        grossPayoutMinor: Number(query.payout_minor || query.grossPayoutMinor || 0),
        status: (String(query.status || 'conversion') as CpaPostbackInput['status']),
        signature: String(sigHeader || query.sig || query.signature || ''),
      },
      {
        ip: getClientIp(req),
        headers: { 'x-cpa-signature': sigHeader ? 'present' : 'absent', 'user-agent': req.headers['user-agent'] },
        rawPayload: query,
      }
    );
  }
}

@Controller('admin/cpa')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminCpaController {
  constructor(private readonly cpa: CpaService) {}

  @Get('networks')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_READ)
  listNetworks() {
    return this.cpa.listNetworksAdmin();
  }

  @Post('networks')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_WRITE)
  createNetwork(@Body() dto: CreateCpaNetworkDto, @Req() req: AuthenticatedAdminRequest) {
    return this.cpa.createNetwork(dto, req);
  }

  @Patch('networks/:id')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_WRITE)
  updateNetwork(
    @Param('id') id: string,
    @Body() dto: UpdateCpaNetworkDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.cpa.updateNetwork(id, dto, req);
  }

  @Get('offers')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_READ)
  listOffers() {
    return this.cpa.listOffersAdmin();
  }

  @Post('offers')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_WRITE)
  createOffer(@Body() dto: CreateCpaOfferDto, @Req() req: AuthenticatedAdminRequest) {
    return this.cpa.createOffer(dto, req);
  }

  @Patch('offers/:id')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_WRITE)
  updateOffer(
    @Param('id') id: string,
    @Body() dto: UpdateCpaOfferDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.cpa.updateOffer(id, dto, req);
  }

  @Get('conversions')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_READ)
  listConversions(@Query('status') status?: string) {
    return this.cpa.listConversionsAdmin(status);
  }

  @Post('conversions/:id/approve')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_WRITE)
  approve(@Param('id') id: string, @Req() req: AuthenticatedAdminRequest) {
    return this.cpa.approveConversion(id, req.authAdmin.adminId, {
      forceNow: true,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('conversions/approve-due')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_WRITE)
  approveDue(@Req() req: AuthenticatedAdminRequest) {
    return this.cpa.approveAllDueConversions(req.authAdmin.adminId, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('conversions/:id/chargeback')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_WRITE)
  chargeback(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.cpa.chargebackConversion(id, {
      actorType: 'admin',
      adminId: req.authAdmin.adminId,
      reason: body.reason || 'Admin chargeback reversal',
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Get('webhooks')
  @RequirePermissions(ADMIN_PERMISSIONS.CPA_READ)
  listWebhooks() {
    return this.cpa.listRecentWebhooks();
  }
}

@Module({
  imports: [GeoModule, LedgerModule, AdminModule, OrdersModule],
  controllers: [UserCpaController, CpaWebhooksController, AdminCpaController],
  providers: [CpaService],
  exports: [CpaService],
})
export class CpaModule {}
