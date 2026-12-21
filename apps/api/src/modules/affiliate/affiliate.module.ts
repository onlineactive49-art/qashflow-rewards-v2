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
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { convertUsdMinorToDisplay, type LanguageCode } from '@qashflow/shared';
import { DatabaseService } from '../../common/db/database.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import { computeSellerCommissionMinor } from '../catalog/catalog.module';
import { UserAuthGuard, type AuthenticatedUserRequest } from '../auth/auth.guards';

class CreateAffiliateLinkDto {
  @IsIn(['product', 'service', 'storefront'])
  targetType!: 'product' | 'service' | 'storefront';

  @IsOptional()
  @IsUUID()
  productId?: string;

  @IsOptional()
  @IsUUID()
  serviceId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 160)
  customHeadline?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  utmSource?: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  utmCampaign?: string;
}

@Injectable()
export class AffiliateService {
  constructor(
    private readonly db: DatabaseService,
    private readonly geo: GeoService
  ) {}

  private generateCode(): string {
    return `QF${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  }

  async createLink(userId: string, dto: CreateAffiliateLinkDto) {
    let targetSlug = 'store';
    let targetTitleAr = 'متجر المسوق';
    let targetTitleEn = 'Marketer Storefront';

    if (dto.targetType === 'product') {
      if (!dto.productId) {
        throw new BadRequestException({ code: 'PRODUCT_ID_REQUIRED', message: 'productId is required for product links' });
      }
      const pRes = await this.db.query<{
        id: string;
        slug: string;
        title_ar: string;
        title_en: string;
        status: string;
        approval_status: string;
      }>(
        `SELECT p.id, p.slug, p.title_ar, p.title_en, p.status, s.approval_status
         FROM products p
         JOIN suppliers s ON s.id = p.supplier_id
         WHERE p.id = $1`,
        [dto.productId]
      );
      const prod = pRes.rows[0];
      if (!prod || prod.status !== 'active' || prod.approval_status !== 'approved') {
        throw new NotFoundException({ code: 'PRODUCT_NOT_AVAILABLE', message: 'Active approved product not found' });
      }
      targetSlug = prod.slug;
      targetTitleAr = prod.title_ar;
      targetTitleEn = prod.title_en;
    } else if (dto.targetType === 'service') {
      if (!dto.serviceId) {
        throw new BadRequestException({ code: 'SERVICE_ID_REQUIRED', message: 'serviceId is required for service links' });
      }
      const sRes = await this.db.query<{
        id: string;
        slug: string;
        title_ar: string;
        title_en: string;
        is_active: boolean;
        compliance_approved: boolean;
        approval_status: string;
      }>(
        `SELECT sv.id, sv.slug, sv.title_ar, sv.title_en, sv.is_active, sv.compliance_approved, s.approval_status
         FROM services sv
         JOIN suppliers s ON s.id = sv.supplier_id
         WHERE sv.id = $1`,
        [dto.serviceId]
      );
      const srv = sRes.rows[0];
      if (!srv || !srv.is_active || !srv.compliance_approved || srv.approval_status !== 'approved') {
        throw new NotFoundException({ code: 'SERVICE_NOT_AVAILABLE', message: 'Active compliant service not found' });
      }
      targetSlug = srv.slug;
      targetTitleAr = srv.title_ar;
      targetTitleEn = srv.title_en;
    }

    // Reuse existing active link if user requests default link with no custom UTM/headline
    if (!dto.customHeadline && !dto.utmSource && !dto.utmCampaign) {
      const existing = await this.db.query<{
        id: string;
        code: string;
        clicks_count: string;
        orders_count: string;
        created_at: Date;
      }>(
        `SELECT id, code, clicks_count, orders_count, created_at
         FROM affiliate_links
         WHERE user_id = $1
           AND target_type = $2
           AND (($3::uuid IS NULL AND product_id IS NULL) OR product_id = $3::uuid)
           AND (($4::uuid IS NULL AND service_id IS NULL) OR service_id = $4::uuid)
           AND custom_headline IS NULL
           AND utm_source IS NULL
           AND utm_campaign IS NULL
           AND is_active = true
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId, dto.targetType, dto.productId || null, dto.serviceId || null]
      );
      if (existing.rowCount && existing.rowCount > 0) {
        const row = existing.rows[0];
        return {
          id: row.id,
          code: row.code,
          targetType: dto.targetType,
          productId: dto.productId || null,
          serviceId: dto.serviceId || null,
          targetSlug,
          targetTitleAr,
          targetTitleEn,
          storefrontPath: `/s/${row.code}/${targetSlug}`,
          clicksCount: Number(row.clicks_count),
          ordersCount: Number(row.orders_count),
          reused: true,
          createdAt: row.created_at.toISOString(),
        };
      }
    }

    const code = this.generateCode();
    const res = await this.db.query<{ id: string; code: string; created_at: Date }>(
      `INSERT INTO affiliate_links
         (user_id, code, target_type, product_id, service_id, custom_headline, utm_source, utm_campaign)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id, code, created_at`,
      [
        userId,
        code,
        dto.targetType,
        dto.productId || null,
        dto.serviceId || null,
        dto.customHeadline?.trim() || null,
        dto.utmSource?.trim() || null,
        dto.utmCampaign?.trim() || null,
      ]
    );
    const created = res.rows[0];

    return {
      id: created.id,
      code: created.code,
      targetType: dto.targetType,
      productId: dto.productId || null,
      serviceId: dto.serviceId || null,
      targetSlug,
      targetTitleAr,
      targetTitleEn,
      customHeadline: dto.customHeadline?.trim() || null,
      utmSource: dto.utmSource?.trim() || null,
      utmCampaign: dto.utmCampaign?.trim() || null,
      storefrontPath: `/s/${created.code}/${targetSlug}`,
      clicksCount: 0,
      ordersCount: 0,
      reused: false,
      createdAt: created.created_at.toISOString(),
    };
  }

  async listUserLinks(userId: string) {
    const res = await this.db.query<{
      id: string;
      code: string;
      target_type: string;
      product_id: string | null;
      service_id: string | null;
      custom_headline: string | null;
      utm_source: string | null;
      utm_campaign: string | null;
      clicks_count: string;
      orders_count: string;
      is_active: boolean;
      created_at: Date;
      p_slug: string | null;
      p_type: string | null;
      p_title_ar: string | null;
      p_title_en: string | null;
      p_title_fr: string | null;
      p_price: string | null;
      p_comm_type: string | null;
      p_comm_val: string | null;
      s_slug: string | null;
      s_title_ar: string | null;
      s_title_en: string | null;
      s_title_fr: string | null;
      s_price: string | null;
      s_comm: string | null;
    }>(
      `SELECT l.*,
              p.slug AS p_slug, p.product_type AS p_type, p.title_ar AS p_title_ar,
              p.title_en AS p_title_en, p.title_fr AS p_title_fr, p.selling_price_minor AS p_price,
              p.affiliate_commission_type AS p_comm_type, p.affiliate_commission_value AS p_comm_val,
              sv.slug AS s_slug, sv.title_ar AS s_title_ar, sv.title_en AS s_title_en,
              sv.title_fr AS s_title_fr, sv.selling_price_minor AS s_price, sv.affiliate_commission_minor AS s_comm
       FROM affiliate_links l
       LEFT JOIN products p ON p.id = l.product_id
       LEFT JOIN services sv ON sv.id = l.service_id
       WHERE l.user_id = $1
       ORDER BY l.created_at DESC`,
      [userId]
    );

    return res.rows.map((r) => {
      const clicks = Number(r.clicks_count);
      const orders = Number(r.orders_count);
      const slug = r.p_slug || r.s_slug || 'store';
      const sellingPriceMinor = r.p_price ? Number(r.p_price) : r.s_price ? Number(r.s_price) : 0;
      const commissionMinor =
        r.p_price && r.p_comm_type && r.p_comm_val
          ? computeSellerCommissionMinor({
              sellingPriceMinor,
              commissionType: r.p_comm_type,
              commissionValue: Number(r.p_comm_val),
            })
          : r.s_comm
            ? Number(r.s_comm)
            : 0;

      return {
        id: r.id,
        code: r.code,
        targetType: r.target_type,
        itemKind: r.p_type || (r.service_id ? 'service' : 'storefront'),
        productId: r.product_id,
        serviceId: r.service_id,
        targetSlug: slug,
        targetTitleAr: r.p_title_ar || r.s_title_ar || 'متجر المسوق',
        targetTitleEn: r.p_title_en || r.s_title_en || 'Marketer Storefront',
        targetTitleFr: r.p_title_fr || r.s_title_fr || 'Boutique Affilié',
        sellingPriceMinor,
        commissionMinor,
        customHeadline: r.custom_headline,
        utmSource: r.utm_source,
        utmCampaign: r.utm_campaign,
        clicksCount: clicks,
        ordersCount: orders,
        conversionRatePct: clicks > 0 ? Number(((orders / clicks) * 100).toFixed(2)) : 0,
        storefrontPath: `/s/${r.code}/${slug}`,
        isActive: r.is_active,
        createdAt: r.created_at.toISOString(),
      };
    });
  }

  async getMarketerStats(userId: string) {
    const [linksRes, commRes, ordersRes] = await Promise.all([
      this.db.query<{ links: string; clicks: string; orders: string }>(
        `SELECT COUNT(*) AS links, COALESCE(SUM(clicks_count),0) AS clicks, COALESCE(SUM(orders_count),0) AS orders
         FROM affiliate_links WHERE user_id = $1`,
        [userId]
      ),
      this.db.query<{ pending: string; available: string; reversed: string }>(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'pending'   THEN amount_minor ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN status = 'available' THEN amount_minor ELSE 0 END), 0) AS available,
           COALESCE(SUM(CASE WHEN status = 'reversed'  THEN amount_minor ELSE 0 END), 0) AS reversed
         FROM affiliate_commissions WHERE user_id = $1`,
        [userId]
      ),
      this.db.query<{ total: string; delivered: string; returned: string }>(
        `SELECT
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE order_status IN ('delivered','completed')) AS delivered,
           COUNT(*) FILTER (WHERE order_status IN ('returned','refunded','cancelled')) AS returned
         FROM orders WHERE affiliate_user_id = $1`,
        [userId]
      ),
    ]);

    const clicks = Number(linksRes.rows[0]?.clicks || 0);
    const totalOrders = Number(ordersRes.rows[0]?.total || 0);

    return {
      linksCount: Number(linksRes.rows[0]?.links || 0),
      totalClicks: clicks,
      totalOrders,
      deliveredOrders: Number(ordersRes.rows[0]?.delivered || 0),
      returnedOrders: Number(ordersRes.rows[0]?.returned || 0),
      conversionRatePct: clicks > 0 ? Number(((totalOrders / clicks) * 100).toFixed(2)) : 0,
      pendingCommissionsMinor: Number(commRes.rows[0]?.pending || 0),
      availableCommissionsMinor: Number(commRes.rows[0]?.available || 0),
      reversedCommissionsMinor: Number(commRes.rows[0]?.reversed || 0),
    };
  }

  async resolveStorefront(
    affCode: string,
    slug: string,
    params: {
      countryCode?: string;
      currencyCode?: string;
      lang?: LanguageCode;
      cfCountry?: string;
      edgeCountry?: string;
      acceptLanguage?: string;
    }
  ) {
    const cleanCode = affCode.trim().toUpperCase();
    const cleanSlug = slug.trim().toLowerCase();

    const linkRes = await this.db.query<{
      id: string;
      user_id: string;
      code: string;
      target_type: string;
      product_id: string | null;
      service_id: string | null;
      custom_headline: string | null;
      clicks_count: string;
      marketer_name: string;
      user_status: string;
    }>(
      `SELECT l.id, l.user_id, l.code, l.target_type, l.product_id, l.service_id,
              l.custom_headline, l.clicks_count, p.full_name AS marketer_name, u.status AS user_status
       FROM affiliate_links l
       JOIN users u ON u.id = l.user_id
       JOIN user_profiles p ON p.user_id = l.user_id
       WHERE UPPER(l.code) = $1 AND l.is_active = true`,
      [cleanCode]
    );
    const link = linkRes.rows[0];
    if (!link || link.user_status !== 'active') {
      throw new NotFoundException({ code: 'AFFILIATE_LINK_NOT_FOUND', message: 'Affiliate link is invalid or inactive' });
    }

    const detected = await this.geo.detectCountry({
      overrideCode: params.countryCode,
      cfCountry: params.cfCountry,
      edgeCountry: params.edgeCountry,
      acceptLanguage: params.acceptLanguage,
    });
    const curr = params.currencyCode
      ? await this.geo.getCurrencyOrDefault(params.currencyCode)
      : detected.currency;
    const lang: LanguageCode = params.lang || 'ar';

    // Try matching product first
    if (link.target_type === 'product' || link.target_type === 'storefront') {
      const pRes = await this.db.query<{
        id: string;
        sku: string;
        slug: string;
        product_type: 'physical' | 'digital';
        title_ar: string;
        title_en: string;
        title_fr: string;
        description_ar: string;
        description_en: string;
        description_fr: string;
        images: string[];
        specs: Record<string, unknown>;
        selling_price_minor: string;
        stock_quantity: number | null;
        available_countries: string[];
        cod_allowed: boolean;
        refund_window_days: number;
        digital_category: string | null;
        delivery_mode: string | null;
        max_downloads: number | null;
        supplier_name: string;
      }>(
        `SELECT p.*, s.name AS supplier_name, dp.digital_category, dp.delivery_mode, dp.max_downloads
         FROM products p
         JOIN suppliers s ON s.id = p.supplier_id
         LEFT JOIN digital_products dp ON dp.product_id = p.id
         WHERE p.status = 'active' AND s.approval_status = 'approved'
           AND (($1::uuid IS NOT NULL AND p.id = $1::uuid) OR LOWER(p.slug) = $2)
         LIMIT 1`,
        [link.product_id, cleanSlug]
      );

      if (pRes.rowCount && pRes.rowCount > 0) {
        const prod = pRes.rows[0];
        if (link.product_id && prod.slug.toLowerCase() !== cleanSlug) {
          throw new NotFoundException({ code: 'STOREFRONT_SLUG_MISMATCH', message: 'Product slug does not match link' });
        }

        const updatedLink = await this.db.query<{ clicks_count: string }>(
          `UPDATE affiliate_links SET clicks_count = clicks_count + 1 WHERE id = $1 RETURNING clicks_count`,
          [link.id]
        );

        const priceMinor = Number(prod.selling_price_minor);
        const shipMinor = prod.product_type === 'physical' ? detected.country.defaultShippingFeeMinor : 0;

        return {
          kind: prod.product_type,
          affiliateLink: {
            id: link.id,
            code: link.code,
            marketerName: link.marketer_name,
            customHeadline: link.custom_headline,
            clicksCount: Number(updatedLink.rows[0]?.clicks_count || link.clicks_count),
          },
          geo: {
            country: detected.country,
            currency: curr,
          },
          item: {
            id: prod.id,
            sku: prod.sku,
            slug: prod.slug,
            productType: prod.product_type,
            supplierName: prod.supplier_name,
            titleAr: prod.title_ar,
            titleEn: prod.title_en,
            titleFr: prod.title_fr,
            descriptionAr: prod.description_ar,
            descriptionEn: prod.description_en,
            descriptionFr: prod.description_fr,
            images: prod.images || [],
            specs: prod.specs || {},
            sellingPriceMinor: priceMinor,
            sellingPriceFormatted: convertUsdMinorToDisplay(priceMinor, curr, lang).formatted,
            shippingMinor: shipMinor,
            shippingFormatted: convertUsdMinorToDisplay(shipMinor, curr, lang).formatted,
            totalEstimatedMinor: priceMinor + shipMinor,
            totalEstimatedFormatted: convertUsdMinorToDisplay(priceMinor + shipMinor, curr, lang).formatted,
            stockQuantity: prod.stock_quantity,
            availableCountries: prod.available_countries.map((c) => c.trim()),
            codAllowed: prod.cod_allowed,
            refundWindowDays: prod.refund_window_days,
            digitalCategory: prod.digital_category,
            deliveryMode: prod.delivery_mode,
            maxDownloads: prod.max_downloads,
          },
        };
      }
    }

    // Try matching compliant digital service
    if (link.target_type === 'service' || link.target_type === 'storefront') {
      const sRes = await this.db.query<{
        id: string;
        slug: string;
        title_ar: string;
        title_en: string;
        title_fr: string;
        description_ar: string;
        description_en: string;
        description_fr: string;
        selling_price_minor: string;
        delivery_time_hours: number;
        brief_schema: unknown[];
        supplier_name: string;
      }>(
        `SELECT sv.*, s.name AS supplier_name
         FROM services sv
         JOIN suppliers s ON s.id = sv.supplier_id
         WHERE sv.is_active = true AND sv.compliance_approved = true AND s.approval_status = 'approved'
           AND (($1::uuid IS NOT NULL AND sv.id = $1::uuid) OR LOWER(sv.slug) = $2)
         LIMIT 1`,
        [link.service_id, cleanSlug]
      );

      if (sRes.rowCount && sRes.rowCount > 0) {
        const srv = sRes.rows[0];
        const updatedLink = await this.db.query<{ clicks_count: string }>(
          `UPDATE affiliate_links SET clicks_count = clicks_count + 1 WHERE id = $1 RETURNING clicks_count`,
          [link.id]
        );
        const priceMinor = Number(srv.selling_price_minor);
        return {
          kind: 'service',
          affiliateLink: {
            id: link.id,
            code: link.code,
            marketerName: link.marketer_name,
            customHeadline: link.custom_headline,
            clicksCount: Number(updatedLink.rows[0]?.clicks_count || link.clicks_count),
          },
          geo: {
            country: detected.country,
            currency: curr,
          },
          item: {
            id: srv.id,
            slug: srv.slug,
            supplierName: srv.supplier_name,
            titleAr: srv.title_ar,
            titleEn: srv.title_en,
            titleFr: srv.title_fr,
            descriptionAr: srv.description_ar,
            descriptionEn: srv.description_en,
            descriptionFr: srv.description_fr,
            sellingPriceMinor: priceMinor,
            sellingPriceFormatted: convertUsdMinorToDisplay(priceMinor, curr, lang).formatted,
            deliveryTimeHours: srv.delivery_time_hours,
            briefSchema: srv.brief_schema || [],
          },
        };
      }
    }

    throw new NotFoundException({ code: 'STOREFRONT_ITEM_NOT_FOUND', message: 'Storefront item not found' });
  }
}

@Controller('affiliate')
@UseGuards(UserAuthGuard)
export class AffiliateController {
  constructor(private readonly affiliate: AffiliateService) {}

  @Post('links')
  createLink(@Req() req: AuthenticatedUserRequest, @Body() dto: CreateAffiliateLinkDto) {
    return this.affiliate.createLink(req.authUser.userId, dto);
  }

  @Get('links')
  listLinks(@Req() req: AuthenticatedUserRequest) {
    return this.affiliate.listUserLinks(req.authUser.userId);
  }

  @Get('stats')
  getStats(@Req() req: AuthenticatedUserRequest) {
    return this.affiliate.getMarketerStats(req.authUser.userId);
  }
}

@Controller('storefront')
export class StorefrontController {
  constructor(private readonly affiliate: AffiliateService) {}

  @Get(':affCode/:slug')
  resolve(
    @Param('affCode') affCode: string,
    @Param('slug') slug: string,
    @Query('country') country?: string,
    @Query('currency') currency?: string,
    @Query('lang') lang?: LanguageCode,
    @Headers('cf-ipcountry') cfCountry?: string,
    @Headers('x-country-code') xCountry?: string,
    @Headers('accept-language') acceptLanguage?: string
  ) {
    return this.affiliate.resolveStorefront(affCode, slug, {
      countryCode: country,
      currencyCode: currency,
      lang,
      cfCountry,
      edgeCountry: xCountry,
      acceptLanguage,
    });
  }
}

@Module({
  imports: [GeoModule],
  controllers: [AffiliateController, StorefrontController],
  providers: [AffiliateService],
  exports: [AffiliateService],
})
export class AffiliateModule {}
