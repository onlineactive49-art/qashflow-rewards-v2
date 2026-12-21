import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, Length } from 'class-validator';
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

const CACHE_PUBLIC_MARKETING = 'marketing:public_config:v1';

class CreateAdPlacementDto {
  @IsString()
  @Length(2, 80)
  name!: string;

  @IsIn(['admob', 'adsterra', 'custom_display', 'direct_sponsor'])
  provider!: 'admob' | 'adsterra' | 'custom_display' | 'direct_sponsor';

  @IsIn(['home_banner', 'catalog_inline', 'footer_native', 'mobile_banner', 'storefront_footer'])
  slot!: 'home_banner' | 'catalog_inline' | 'footer_native' | 'mobile_banner' | 'storefront_footer';

  @IsIn(['web', 'android', 'both'])
  platform!: 'web' | 'android' | 'both';

  @IsOptional()
  @IsString()
  unitOrZoneId?: string;

  @IsOptional()
  @IsString()
  scriptOrBannerUrl?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedCountries?: string[];

  /**
   * Strictly prohibited to be true — enforces policy separation between display ads and cash rewards.
   */
  @IsOptional()
  @IsBoolean()
  cashRewardCoupled?: boolean;

  @IsOptional()
  @IsBoolean()
  policyVerified?: boolean;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsObject()
  serverSecrets?: Record<string, string>;
}

class UpdateAdPlacementDto {
  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  cashRewardCoupled?: boolean;

  @IsOptional()
  @IsString()
  unitOrZoneId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedCountries?: string[];
}

class UpdatePixelsDto {
  @IsOptional()
  @IsString()
  metaPixelId?: string;

  @IsOptional()
  @IsBoolean()
  metaEnabled?: boolean;

  @IsOptional()
  @IsString()
  metaCapiAccessToken?: string;

  @IsOptional()
  @IsString()
  tiktokPixelId?: string;

  @IsOptional()
  @IsBoolean()
  tiktokEnabled?: boolean;

  @IsOptional()
  @IsString()
  ga4MeasurementId?: string;

  @IsOptional()
  @IsBoolean()
  ga4Enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  consentRequired?: boolean;
}

class UpdateSeoDto {
  @IsOptional()
  @IsString()
  siteTitleAr?: string;

  @IsOptional()
  @IsString()
  siteTitleEn?: string;

  @IsOptional()
  @IsString()
  siteTitleFr?: string;

  @IsOptional()
  @IsString()
  metaDescriptionAr?: string;

  @IsOptional()
  @IsString()
  metaDescriptionEn?: string;

  @IsOptional()
  @IsString()
  canonicalBaseUrl?: string;

  @IsOptional()
  @IsBoolean()
  robotsIndex?: boolean;
}

@Injectable()
export class MarketingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly cryptoService: CryptoService,
    private readonly audit: AuditLogService
  ) {}

  async listAdPlacements() {
    const res = await this.db.query<{
      id: string;
      name: string;
      adapter_key: string;
      endpoint_url: string | null;
      config_public: Record<string, unknown>;
      is_enabled: boolean;
      updated_at: Date;
    }>(
      `SELECT id, name, adapter_key, endpoint_url, config_public, is_enabled, updated_at
       FROM api_integrations
       WHERE category = 'advertising'
       ORDER BY updated_at DESC`
    );
    return res.rows.map((r) => ({
      id: r.id,
      name: r.name,
      provider: r.adapter_key,
      scriptOrBannerUrl: r.endpoint_url,
      config: r.config_public || {},
      cashRewardCoupled: false,
      isEnabled: r.is_enabled,
      updatedAt: r.updated_at.toISOString(),
    }));
  }

  async createAdPlacement(dto: CreateAdPlacementDto, req: AuthenticatedAdminRequest) {
    // Hard policy invariant: Display/AdMob/Adsterra ads must NEVER be coupled to withdrawable cash rewards
    if (dto.cashRewardCoupled === true) {
      throw new BadRequestException({
        code: 'AD_REWARD_COUPLING_PROHIBITED',
        message:
          'Traditional display ads (including AdMob and Adsterra) must be strictly separated from withdrawable cash rewards.',
      });
    }
    if (dto.isEnabled === true && dto.policyVerified !== true) {
      throw new BadRequestException({
        code: 'AD_POLICY_VERIFICATION_REQUIRED',
        message: 'Provider policy compliance must be verified before enabling an ad placement.',
      });
    }

    const allowedCountries = Array.from(
      new Set((dto.allowedCountries || []).map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))
    );
    const configPublic = {
      slot: dto.slot,
      platform: dto.platform,
      unitOrZoneId: dto.unitOrZoneId?.trim() || '',
      allowedCountries,
      policyVerified: dto.policyVerified === true,
      cashRewardCoupled: false,
    };
    const secretsEnc = dto.serverSecrets
      ? this.cryptoService.encryptSecret(JSON.stringify(dto.serverSecrets))
      : null;

    const res = await this.db.query<{ id: string }>(
      `INSERT INTO api_integrations
         (category, name, adapter_key, endpoint_url, config_public, secrets_encrypted, health_status, is_enabled)
       VALUES ('advertising',$1,$2,$3,$4::jsonb,$5,'configured',$6)
       RETURNING id`,
      [
        dto.name.trim(),
        dto.provider,
        dto.scriptOrBannerUrl?.trim() || null,
        JSON.stringify(configPublic),
        secretsEnc,
        dto.isEnabled === true,
      ]
    );
    await this.redis.del(CACHE_PUBLIC_MARKETING);

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'ads.placement_created',
      resourceType: 'api_integrations',
      resourceId: res.rows[0].id,
      afterState: { name: dto.name, provider: dto.provider, slot: dto.slot, cashRewardCoupled: false },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: res.rows[0].id, ...configPublic, isEnabled: dto.isEnabled === true };
  }

  async updateAdPlacement(id: string, dto: UpdateAdPlacementDto, req: AuthenticatedAdminRequest) {
    if (dto.cashRewardCoupled === true) {
      throw new BadRequestException({
        code: 'AD_REWARD_COUPLING_PROHIBITED',
        message: 'Coupling ads to withdrawable cash rewards is permanently prohibited.',
      });
    }
    const existing = await this.db.query<{ config_public: Record<string, unknown>; is_enabled: boolean }>(
      `SELECT config_public, is_enabled FROM api_integrations WHERE id = $1 AND category = 'advertising'`,
      [id]
    );
    if (!existing.rowCount) {
      throw new NotFoundException({ code: 'AD_PLACEMENT_NOT_FOUND', message: 'Ad placement not found' });
    }
    const nextConfig = {
      ...(existing.rows[0].config_public || {}),
      ...(dto.unitOrZoneId !== undefined ? { unitOrZoneId: dto.unitOrZoneId.trim() } : {}),
      ...(dto.allowedCountries !== undefined
        ? {
            allowedCountries: dto.allowedCountries
              .map((c) => c.trim().toUpperCase())
              .filter((c) => /^[A-Z]{2}$/.test(c)),
          }
        : {}),
      cashRewardCoupled: false,
    };
    const nextEnabled = dto.isEnabled ?? existing.rows[0].is_enabled;
    await this.db.query(
      `UPDATE api_integrations SET config_public = $2::jsonb, is_enabled = $3, updated_at = now() WHERE id = $1`,
      [id, JSON.stringify(nextConfig), nextEnabled]
    );
    await this.redis.del(CACHE_PUBLIC_MARKETING);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'ads.placement_updated',
      resourceType: 'api_integrations',
      resourceId: id,
      afterState: { isEnabled: nextEnabled, config: nextConfig },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id, isEnabled: nextEnabled, config: nextConfig };
  }

  async getPixelsAdmin() {
    const [setRes, capiRes] = await Promise.all([
      this.db.query<{ value: Record<string, unknown> }>(`SELECT value FROM system_settings WHERE key = 'tracking_pixels'`),
      this.db.query<{ id: string }>(`SELECT id FROM api_integrations WHERE category = 'analytics_capi' AND adapter_key = 'meta_capi' LIMIT 1`),
    ]);
    const val = setRes.rows[0]?.value || {};
    return {
      metaPixelId: String(val.metaPixelId || ''),
      metaEnabled: Boolean(val.metaEnabled),
      hasMetaCapiSecret: (capiRes.rowCount || 0) > 0,
      tiktokPixelId: String(val.tiktokPixelId || ''),
      tiktokEnabled: Boolean(val.tiktokEnabled),
      ga4MeasurementId: String(val.ga4MeasurementId || ''),
      ga4Enabled: Boolean(val.ga4Enabled),
      consentRequired: val.consentRequired !== false,
    };
  }

  async updatePixels(dto: UpdatePixelsDto, req: AuthenticatedAdminRequest) {
    const current = await this.getPixelsAdmin();
    const nextPublic = {
      metaPixelId: dto.metaPixelId !== undefined ? dto.metaPixelId.trim() : current.metaPixelId,
      metaEnabled: dto.metaEnabled ?? current.metaEnabled,
      tiktokPixelId: dto.tiktokPixelId !== undefined ? dto.tiktokPixelId.trim() : current.tiktokPixelId,
      tiktokEnabled: dto.tiktokEnabled ?? current.tiktokEnabled,
      ga4MeasurementId: dto.ga4MeasurementId !== undefined ? dto.ga4MeasurementId.trim() : current.ga4MeasurementId,
      ga4Enabled: dto.ga4Enabled ?? current.ga4Enabled,
      consentRequired: dto.consentRequired ?? current.consentRequired,
    };

    await this.db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ('tracking_pixels', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(nextPublic), req.authAdmin.adminId]
    );

    // Server-side Meta Conversion API token is encrypted at rest and NEVER returned to frontend
    if (dto.metaCapiAccessToken && dto.metaCapiAccessToken.trim()) {
      const enc = this.cryptoService.encryptSecret(dto.metaCapiAccessToken.trim());
      const existing = await this.db.query<{ id: string }>(
        `SELECT id FROM api_integrations WHERE category = 'analytics_capi' AND adapter_key = 'meta_capi' LIMIT 1`
      );
      if (existing.rowCount && existing.rowCount > 0) {
        await this.db.query(
          `UPDATE api_integrations SET secrets_encrypted = $2, is_enabled = true, updated_at = now() WHERE id = $1`,
          [existing.rows[0].id, enc]
        );
      } else {
        await this.db.query(
          `INSERT INTO api_integrations (category, name, adapter_key, secrets_encrypted, health_status, is_enabled)
           VALUES ('analytics_capi', 'Meta Conversions API (Server)', 'meta_capi', $1, 'configured', true)`,
          [enc]
        );
      }
    }

    await this.redis.del(CACHE_PUBLIC_MARKETING);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'marketing.pixels_updated',
      resourceType: 'system_settings',
      resourceId: 'tracking_pixels',
      afterState: nextPublic,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return this.getPixelsAdmin();
  }

  async getSeoSettings() {
    const res = await this.db.query<{ value: Record<string, unknown> }>(
      `SELECT value FROM system_settings WHERE key = 'seo'`
    );
    const val = res.rows[0]?.value || {};
    return {
      siteTitleAr: String(val.siteTitleAr || 'QashFlow Rewards — منصة التجارة الإلكترونية والتسويق بالعمولة'),
      siteTitleEn: String(val.siteTitleEn || 'QashFlow Rewards — Social Commerce & Affiliate Platform'),
      siteTitleFr: String(val.siteTitleFr || 'QashFlow Rewards — E-Commerce & Affiliation'),
      metaDescriptionAr: String(
        val.metaDescriptionAr || 'منصة عربية متكاملة للتسويق بالعمولة للمنتجات الملموسة والرقمية والخدمات والمهام.'
      ),
      metaDescriptionEn: String(
        val.metaDescriptionEn || 'MENA & Global affiliate social commerce platform with verified double-entry payouts.'
      ),
      canonicalBaseUrl: String(val.canonicalBaseUrl || ''),
      robotsIndex: val.robotsIndex !== false,
    };
  }

  async updateSeoSettings(dto: UpdateSeoDto, req: AuthenticatedAdminRequest) {
    const cur = await this.getSeoSettings();
    const next = {
      siteTitleAr: dto.siteTitleAr?.trim() ?? cur.siteTitleAr,
      siteTitleEn: dto.siteTitleEn?.trim() ?? cur.siteTitleEn,
      siteTitleFr: dto.siteTitleFr?.trim() ?? cur.siteTitleFr,
      metaDescriptionAr: dto.metaDescriptionAr?.trim() ?? cur.metaDescriptionAr,
      metaDescriptionEn: dto.metaDescriptionEn?.trim() ?? cur.metaDescriptionEn,
      canonicalBaseUrl: dto.canonicalBaseUrl?.trim() ?? cur.canonicalBaseUrl,
      robotsIndex: dto.robotsIndex ?? cur.robotsIndex,
    };
    await this.db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ('seo', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(next), req.authAdmin.adminId]
    );
    await this.redis.del(CACHE_PUBLIC_MARKETING);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'marketing.seo_updated',
      resourceType: 'system_settings',
      resourceId: 'seo',
      afterState: next,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return next;
  }

  /**
   * Public frontend runtime config — strictly sanitized (zero secrets, zero private API keys).
   */
  async getPublicConfig(countryCode?: string) {
    const cached = await this.redis.getJson<{
      pixels: Record<string, unknown>;
      seo: Record<string, unknown>;
      adPlacements: Array<{
        id: string;
        name: string;
        provider: string;
        slot: string;
        platform: string;
        unitOrZoneId: string;
        scriptOrBannerUrl: string | null;
        allowedCountries: string[];
        cashRewardCoupled: false;
      }>;
    }>(CACHE_PUBLIC_MARKETING);

    let full = cached;
    if (!full) {
      const [pixels, seo, ads] = await Promise.all([
        this.getPixelsAdmin(),
        this.getSeoSettings(),
        this.listAdPlacements(),
      ]);
      full = {
        pixels: {
          metaPixelId: pixels.metaEnabled ? pixels.metaPixelId : '',
          tiktokPixelId: pixels.tiktokEnabled ? pixels.tiktokPixelId : '',
          ga4MeasurementId: pixels.ga4Enabled ? pixels.ga4MeasurementId : '',
          consentRequired: pixels.consentRequired,
        },
        seo,
        adPlacements: ads
          .filter((a) => a.isEnabled)
          .map((a) => ({
            id: a.id,
            name: a.name,
            provider: a.provider,
            slot: String(a.config.slot || ''),
            platform: String(a.config.platform || 'web'),
            unitOrZoneId: String(a.config.unitOrZoneId || ''),
            scriptOrBannerUrl: a.scriptOrBannerUrl,
            allowedCountries: Array.isArray(a.config.allowedCountries)
              ? (a.config.allowedCountries as string[])
              : [],
            cashRewardCoupled: false as const,
          })),
      };
      await this.redis.setJson(CACHE_PUBLIC_MARKETING, full, 60);
    }

    const cc = countryCode?.trim().toUpperCase();
    const filteredAds = cc
      ? full.adPlacements.filter((a) => a.allowedCountries.length === 0 || a.allowedCountries.includes(cc))
      : full.adPlacements;

    return {
      pixels: full.pixels,
      seo: full.seo,
      adPlacements: filteredAds,
    };
  }
}

@Controller('marketing')
export class PublicMarketingController {
  constructor(private readonly marketing: MarketingService) {}

  @Get('public-config')
  getPublic(@Query('country') country?: string) {
    return this.marketing.getPublicConfig(country);
  }
}

@Controller('admin')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminMarketingController {
  constructor(private readonly marketing: MarketingService) {}

  @Get('ads/placements')
  @RequirePermissions(ADMIN_PERMISSIONS.ADS_READ)
  listAds() {
    return this.marketing.listAdPlacements();
  }

  @Post('ads/placements')
  @RequirePermissions(ADMIN_PERMISSIONS.ADS_WRITE)
  createAd(@Body() dto: CreateAdPlacementDto, @Req() req: AuthenticatedAdminRequest) {
    return this.marketing.createAdPlacement(dto, req);
  }

  @Patch('ads/placements/:id')
  @RequirePermissions(ADMIN_PERMISSIONS.ADS_WRITE)
  updateAd(
    @Param('id') id: string,
    @Body() dto: UpdateAdPlacementDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.marketing.updateAdPlacement(id, dto, req);
  }

  @Get('marketing/pixels')
  @RequirePermissions(ADMIN_PERMISSIONS.SETTINGS_READ)
  getPixels() {
    return this.marketing.getPixelsAdmin();
  }

  @Put('marketing/pixels')
  @RequirePermissions(ADMIN_PERMISSIONS.PIXELS_WRITE)
  updatePixels(@Body() dto: UpdatePixelsDto, @Req() req: AuthenticatedAdminRequest) {
    return this.marketing.updatePixels(dto, req);
  }

  @Get('marketing/seo')
  @RequirePermissions(ADMIN_PERMISSIONS.SETTINGS_READ)
  getSeo() {
    return this.marketing.getSeoSettings();
  }

  @Put('marketing/seo')
  @RequirePermissions(ADMIN_PERMISSIONS.SEO_WRITE)
  updateSeo(@Body() dto: UpdateSeoDto, @Req() req: AuthenticatedAdminRequest) {
    return this.marketing.updateSeoSettings(dto, req);
  }
}

@Module({
  imports: [AdminModule],
  controllers: [PublicMarketingController, AdminMarketingController],
  providers: [MarketingService],
  exports: [MarketingService],
})
export class MarketingModule {}
