import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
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
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
} from 'class-validator';
import {
  ADMIN_PERMISSIONS,
  convertUsdMinorToDisplay,
  type CurrencyDto,
  type LanguageCode,
} from '@qashflow/shared';
import { DatabaseService } from '../../common/db/database.module';
import { PrivateStorageService } from '../../common/storage/storage.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  type AuthenticatedAdminRequest,
} from '../auth/auth.guards';
import { AdminModule, AuditLogService } from '../admin/admin.module';

// Strict compliance blocklist against fake engagement / platform manipulation services
const PROHIBITED_SERVICE_PATTERNS = [
  /fake\s*(follower|like|view|subscriber|comment|engagement)/i,
  /buy\s*(followers|likes|views|subscribers)/i,
  /smm\s*panel/i,
  /(متابعين\s*وهميين|زيادة\s*متابعين|شراء\s*لايكات|رشق)/i,
];

class CreatePhysicalProductDto {
  @IsString()
  @Length(2, 64)
  sku!: string;

  @IsString()
  @Length(2, 120)
  slug!: string;

  @IsUUID()
  supplierId!: string;

  @IsUUID()
  categoryId!: string;

  @IsString()
  @Length(2, 180)
  titleAr!: string;

  @IsString()
  @Length(2, 180)
  titleEn!: string;

  @IsString()
  @Length(2, 180)
  titleFr!: string;

  @IsString()
  descriptionAr!: string;

  @IsString()
  descriptionEn!: string;

  @IsString()
  descriptionFr!: string;

  @IsOptional()
  @IsArray()
  images?: string[];

  @IsOptional()
  @IsObject()
  specs?: Record<string, unknown>;

  @IsInt()
  @Min(0)
  supplierCostMinor!: number;

  @IsInt()
  @Min(1)
  sellingPriceMinor!: number;

  @IsIn(['fixed', 'percent'])
  affiliateCommissionType!: 'fixed' | 'percent';

  @IsInt()
  @Min(1)
  affiliateCommissionValue!: number;

  @IsInt()
  @Min(0)
  stockQuantity!: number;

  @IsArray()
  @IsString({ each: true })
  availableCountries!: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  refundWindowDays?: number;
}

class CreateDigitalProductDto {
  @IsString()
  @Length(2, 64)
  sku!: string;

  @IsString()
  @Length(2, 120)
  slug!: string;

  @IsUUID()
  supplierId!: string;

  @IsUUID()
  categoryId!: string;

  @IsString()
  @Length(2, 180)
  titleAr!: string;

  @IsString()
  @Length(2, 180)
  titleEn!: string;

  @IsString()
  @Length(2, 180)
  titleFr!: string;

  @IsString()
  descriptionAr!: string;

  @IsString()
  descriptionEn!: string;

  @IsString()
  descriptionFr!: string;

  @IsIn([
    'ebook',
    'course',
    'template',
    'software_license',
    'ai_subscription',
    'design_resource',
    'business_resource',
    'download',
  ])
  digitalCategory!: string;

  @IsIn(['s3_file', 'license_pool', 'external_provider_api'])
  deliveryMode!: 's3_file' | 'license_pool' | 'external_provider_api';

  @IsOptional()
  @IsString()
  fileBase64?: string;

  @IsOptional()
  @IsString()
  fileName?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxDownloads?: number;

  @IsInt()
  @Min(0)
  supplierCostMinor!: number;

  @IsInt()
  @Min(1)
  sellingPriceMinor!: number;

  @IsIn(['fixed', 'percent'])
  affiliateCommissionType!: 'fixed' | 'percent';

  @IsInt()
  @Min(1)
  affiliateCommissionValue!: number;

  @IsArray()
  @IsString({ each: true })
  availableCountries!: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  refundWindowDays?: number;
}

class CreateServiceDto {
  @IsString()
  @Length(2, 120)
  slug!: string;

  @IsUUID()
  supplierId!: string;

  @IsUUID()
  categoryId!: string;

  @IsString()
  @Length(2, 180)
  titleAr!: string;

  @IsString()
  @Length(2, 180)
  titleEn!: string;

  @IsString()
  @Length(2, 180)
  titleFr!: string;

  @IsString()
  descriptionAr!: string;

  @IsString()
  descriptionEn!: string;

  @IsString()
  descriptionFr!: string;

  @IsInt()
  @Min(0)
  providerCostMinor!: number;

  @IsInt()
  @Min(1)
  sellingPriceMinor!: number;

  @IsInt()
  @Min(1)
  affiliateCommissionMinor!: number;

  @IsInt()
  @Min(1)
  deliveryTimeHours!: number;

  @IsOptional()
  @IsArray()
  briefSchema?: unknown[];

  @IsOptional()
  @IsBoolean()
  complianceApproved?: boolean;
}

export function computeSellerCommissionMinor(params: {
  sellingPriceMinor: number;
  commissionType: string;
  commissionValue: number;
}): number {
  if (params.commissionType === 'percent') {
    return Math.round((params.sellingPriceMinor * params.commissionValue) / 100);
  }
  return params.commissionValue;
}

@Injectable()
export class CatalogService {
  constructor(
    private readonly db: DatabaseService,
    private readonly geo: GeoService,
    private readonly storage: PrivateStorageService,
    private readonly audit: AuditLogService
  ) {}

  async listCategories(catalogType?: string) {
    const params: unknown[] = [];
    let where = 'WHERE is_active = true';
    if (catalogType && ['physical', 'digital', 'service'].includes(catalogType)) {
      params.push(catalogType);
      where += ` AND catalog_type = $1`;
    }
    const res = await this.db.query<{
      id: string;
      catalog_type: string;
      slug: string;
      name_ar: string;
      name_en: string;
      name_fr: string;
      icon: string | null;
      sort_order: number;
    }>(`SELECT id, catalog_type, slug, name_ar, name_en, name_fr, icon, sort_order FROM product_categories ${where} ORDER BY sort_order ASC, name_en ASC`, params);

    return res.rows.map((r) => ({
      id: r.id,
      catalogType: r.catalog_type,
      slug: r.slug,
      nameAr: r.name_ar,
      nameEn: r.name_en,
      nameFr: r.name_fr,
      icon: r.icon,
      sortOrder: r.sort_order,
    }));
  }

  private async resolveCurrency(countryCode?: string, currencyCode?: string): Promise<CurrencyDto> {
    if (currencyCode) return this.geo.getCurrencyOrDefault(currencyCode);
    if (countryCode) {
      try {
        const c = await this.geo.getCountryOrThrow(countryCode);
        return this.geo.getCurrencyOrDefault(c.defaultCurrencyCode);
      } catch {
        // fallback to USD
      }
    }
    return this.geo.getCurrencyOrDefault('USD');
  }

  async listProducts(params: {
    productType: 'physical' | 'digital';
    countryCode?: string;
    currencyCode?: string;
    lang?: LanguageCode;
    search?: string;
    includeAllStatuses?: boolean;
  }) {
    const lang: LanguageCode = params.lang || 'ar';
    const curr = await this.resolveCurrency(params.countryCode, params.currencyCode);
    const values: unknown[] = [params.productType];
    const filters: string[] = ['p.product_type = $1'];

    if (!params.includeAllStatuses) {
      filters.push(`p.status = 'active'`);
      filters.push(`s.approval_status = 'approved'`);
    }
    if (params.countryCode && /^[A-Za-z]{2}$/.test(params.countryCode.trim())) {
      values.push(params.countryCode.trim().toUpperCase());
      filters.push(`$${values.length}::char(2) = ANY(p.available_countries)`);
    }
    if (params.search && params.search.trim()) {
      values.push(`%${params.search.trim()}%`);
      filters.push(
        `(p.title_ar ILIKE $${values.length} OR p.title_en ILIKE $${values.length} OR p.title_fr ILIKE $${values.length} OR p.sku ILIKE $${values.length})`
      );
    }

    const res = await this.db.query<{
      id: string;
      sku: string;
      slug: string;
      supplier_id: string;
      supplier_name: string;
      category_id: string;
      category_name_ar: string;
      category_name_en: string;
      product_type: 'physical' | 'digital';
      title_ar: string;
      title_en: string;
      title_fr: string;
      description_ar: string;
      description_en: string;
      description_fr: string;
      images: string[];
      specs: Record<string, unknown>;
      supplier_cost_minor: string;
      selling_price_minor: string;
      affiliate_commission_type: string;
      affiliate_commission_value: string;
      max_referral_margin_minor: string;
      stock_quantity: number | null;
      available_countries: string[];
      cod_allowed: boolean;
      refund_window_days: number;
      status: string;
      digital_category: string | null;
      delivery_mode: string | null;
      max_downloads: number | null;
      created_at: Date;
    }>(
      `SELECT p.*, s.name AS supplier_name, c.name_ar AS category_name_ar, c.name_en AS category_name_en,
              dp.digital_category, dp.delivery_mode, dp.max_downloads
       FROM products p
       JOIN suppliers s ON s.id = p.supplier_id
       JOIN product_categories c ON c.id = p.category_id
       LEFT JOIN digital_products dp ON dp.product_id = p.id
       WHERE ${filters.join(' AND ')}
       ORDER BY p.created_at DESC`,
      values
    );

    return res.rows.map((r) => {
      const sellingPriceMinor = Number(r.selling_price_minor);
      const sellerCommMinor = computeSellerCommissionMinor({
        sellingPriceMinor,
        commissionType: r.affiliate_commission_type,
        commissionValue: Number(r.affiliate_commission_value),
      });
      return {
        id: r.id,
        sku: r.sku,
        slug: r.slug,
        supplierId: r.supplier_id,
        supplierName: r.supplier_name,
        categoryId: r.category_id,
        categoryNameAr: r.category_name_ar,
        categoryNameEn: r.category_name_en,
        productType: r.product_type,
        titleAr: r.title_ar,
        titleEn: r.title_en,
        titleFr: r.title_fr,
        descriptionAr: r.description_ar,
        descriptionEn: r.description_en,
        descriptionFr: r.description_fr,
        images: r.images || [],
        specs: r.specs || {},
        ...(params.includeAllStatuses ? { supplierCostMinor: Number(r.supplier_cost_minor) } : {}),
        sellingPriceMinor,
        sellingPriceFormatted: convertUsdMinorToDisplay(sellingPriceMinor, curr, lang).formatted,
        affiliateCommissionType: r.affiliate_commission_type,
        affiliateCommissionValue: Number(r.affiliate_commission_value),
        sellerCommissionMinor: sellerCommMinor,
        sellerCommissionFormatted: convertUsdMinorToDisplay(sellerCommMinor, curr, lang).formatted,
        maxReferralMarginMinor: Number(r.max_referral_margin_minor),
        stockQuantity: r.stock_quantity,
        availableCountries: r.available_countries,
        codAllowed: r.cod_allowed,
        refundWindowDays: r.refund_window_days,
        status: r.status,
        digitalCategory: r.digital_category,
        deliveryMode: r.delivery_mode,
        maxDownloads: r.max_downloads,
        displayCurrency: curr.code,
        createdAt: r.created_at.toISOString(),
      };
    });
  }

  async listServices(params: {
    countryCode?: string;
    currencyCode?: string;
    lang?: LanguageCode;
    includeUnapproved?: boolean;
  }) {
    const lang: LanguageCode = params.lang || 'ar';
    const curr = await this.resolveCurrency(params.countryCode, params.currencyCode);
    const where = params.includeUnapproved
      ? ''
      : `WHERE sv.is_active = true AND sv.compliance_approved = true AND s.approval_status = 'approved'`;

    const res = await this.db.query<{
      id: string;
      slug: string;
      supplier_id: string;
      supplier_name: string;
      category_id: string;
      category_name_ar: string;
      category_name_en: string;
      title_ar: string;
      title_en: string;
      title_fr: string;
      description_ar: string;
      description_en: string;
      description_fr: string;
      provider_cost_minor: string;
      selling_price_minor: string;
      profit_margin_minor: string;
      affiliate_commission_minor: string;
      delivery_time_hours: number;
      brief_schema: unknown[];
      compliance_approved: boolean;
      is_active: boolean;
      created_at: Date;
    }>(
      `SELECT sv.*, s.name AS supplier_name, c.name_ar AS category_name_ar, c.name_en AS category_name_en
       FROM services sv
       JOIN suppliers s ON s.id = sv.supplier_id
       JOIN product_categories c ON c.id = sv.category_id
       ${where}
       ORDER BY sv.created_at DESC`
    );

    return res.rows.map((r) => {
      const sellingPriceMinor = Number(r.selling_price_minor);
      const commMinor = Number(r.affiliate_commission_minor);
      return {
        id: r.id,
        slug: r.slug,
        supplierId: r.supplier_id,
        supplierName: r.supplier_name,
        categoryId: r.category_id,
        categoryNameAr: r.category_name_ar,
        categoryNameEn: r.category_name_en,
        titleAr: r.title_ar,
        titleEn: r.title_en,
        titleFr: r.title_fr,
        descriptionAr: r.description_ar,
        descriptionEn: r.description_en,
        descriptionFr: r.description_fr,
        ...(params.includeUnapproved ? { providerCostMinor: Number(r.provider_cost_minor) } : {}),
        sellingPriceMinor,
        sellingPriceFormatted: convertUsdMinorToDisplay(sellingPriceMinor, curr, lang).formatted,
        profitMarginMinor: Number(r.profit_margin_minor),
        affiliateCommissionMinor: commMinor,
        affiliateCommissionFormatted: convertUsdMinorToDisplay(commMinor, curr, lang).formatted,
        deliveryTimeHours: r.delivery_time_hours,
        briefSchema: r.brief_schema || [],
        complianceApproved: r.compliance_approved,
        isActive: r.is_active,
        displayCurrency: curr.code,
        createdAt: r.created_at.toISOString(),
      };
    });
  }

  async createPhysicalProduct(dto: CreatePhysicalProductDto, req: AuthenticatedAdminRequest) {
    if (dto.sellingPriceMinor <= dto.supplierCostMinor) {
      throw new BadRequestException({
        code: 'INVALID_PRICING',
        message: 'Selling price must exceed supplier cost to preserve positive margin',
      });
    }
    const grossMargin = dto.sellingPriceMinor - dto.supplierCostMinor;
    const sellerComm = computeSellerCommissionMinor({
      sellingPriceMinor: dto.sellingPriceMinor,
      commissionType: dto.affiliateCommissionType,
      commissionValue: dto.affiliateCommissionValue,
    });
    if (sellerComm >= grossMargin) {
      throw new BadRequestException({
        code: 'COMMISSION_EXCEEDS_MARGIN',
        message: 'Affiliate commission must be strictly less than gross product margin',
      });
    }
    const maxReferralMargin = grossMargin - sellerComm;
    const countries = dto.availableCountries.map((c) => c.trim().toUpperCase());

    const res = await this.db.query<{ id: string }>(
      `INSERT INTO products
         (sku, slug, supplier_id, category_id, product_type, title_ar, title_en, title_fr,
          description_ar, description_en, description_fr, images, specs,
          supplier_cost_minor, selling_price_minor, affiliate_commission_type, affiliate_commission_value,
          max_referral_margin_minor, stock_quantity, available_countries, cod_allowed, refund_window_days, status)
       VALUES ($1,$2,$3,$4,'physical',$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,true,$20,'active')
       RETURNING id`,
      [
        dto.sku.trim(),
        dto.slug.trim().toLowerCase(),
        dto.supplierId,
        dto.categoryId,
        dto.titleAr.trim(),
        dto.titleEn.trim(),
        dto.titleFr.trim(),
        dto.descriptionAr.trim(),
        dto.descriptionEn.trim(),
        dto.descriptionFr.trim(),
        JSON.stringify(dto.images || []),
        JSON.stringify(dto.specs || {}),
        dto.supplierCostMinor,
        dto.sellingPriceMinor,
        dto.affiliateCommissionType,
        dto.affiliateCommissionValue,
        maxReferralMargin,
        dto.stockQuantity,
        countries,
        dto.refundWindowDays ?? 2,
      ]
    );
    const id = res.rows[0].id;
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'product.physical_created',
      resourceType: 'products',
      resourceId: id,
      afterState: { sku: dto.sku, sellingPriceMinor: dto.sellingPriceMinor, sellerComm, maxReferralMargin },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id, sku: dto.sku, slug: dto.slug.trim().toLowerCase(), maxReferralMarginMinor: maxReferralMargin };
  }

  async createDigitalProduct(dto: CreateDigitalProductDto, req: AuthenticatedAdminRequest) {
    if (dto.sellingPriceMinor <= dto.supplierCostMinor) {
      throw new BadRequestException({ code: 'INVALID_PRICING', message: 'Selling price must exceed supplier cost' });
    }
    const grossMargin = dto.sellingPriceMinor - dto.supplierCostMinor;
    const sellerComm = computeSellerCommissionMinor({
      sellingPriceMinor: dto.sellingPriceMinor,
      commissionType: dto.affiliateCommissionType,
      commissionValue: dto.affiliateCommissionValue,
    });
    if (sellerComm >= grossMargin) {
      throw new BadRequestException({
        code: 'COMMISSION_EXCEEDS_MARGIN',
        message: 'Affiliate commission must be strictly less than gross margin',
      });
    }
    const maxReferralMargin = grossMargin - sellerComm;
    const countries = dto.availableCountries.map((c) => c.trim().toUpperCase());

    let s3ObjectKey: string | null = null;
    let fileSha256: string | null = null;
    let fileSizeBytes: number | null = null;

    if (dto.deliveryMode === 's3_file') {
      const safeName = (dto.fileName || `${dto.slug}.bin`).replace(/[^a-zA-Z0-9._-]/g, '_');
      const rawBuf = dto.fileBase64
        ? Buffer.from(dto.fileBase64, 'base64')
        : Buffer.from(`QashFlow Digital Asset: ${dto.titleEn}\nSKU: ${dto.sku}\n`, 'utf8');
      const stored = this.storage.putPrivateObject(`digital/${dto.sku.trim()}_${safeName}`, rawBuf);
      s3ObjectKey = stored.objectKey;
      fileSha256 = stored.sha256;
      fileSizeBytes = stored.sizeBytes;
    }

    const id = await this.db.withTransaction(async (client) => {
      const pRes = await client.query<{ id: string }>(
        `INSERT INTO products
           (sku, slug, supplier_id, category_id, product_type, title_ar, title_en, title_fr,
            description_ar, description_en, description_fr,
            supplier_cost_minor, selling_price_minor, affiliate_commission_type, affiliate_commission_value,
            max_referral_margin_minor, stock_quantity, available_countries, cod_allowed, refund_window_days, status)
         VALUES ($1,$2,$3,$4,'digital',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NULL,$16,false,$17,'active')
         RETURNING id`,
        [
          dto.sku.trim(),
          dto.slug.trim().toLowerCase(),
          dto.supplierId,
          dto.categoryId,
          dto.titleAr.trim(),
          dto.titleEn.trim(),
          dto.titleFr.trim(),
          dto.descriptionAr.trim(),
          dto.descriptionEn.trim(),
          dto.descriptionFr.trim(),
          dto.supplierCostMinor,
          dto.sellingPriceMinor,
          dto.affiliateCommissionType,
          dto.affiliateCommissionValue,
          maxReferralMargin,
          countries,
          dto.refundWindowDays ?? 7,
        ]
      );
      const productId = pRes.rows[0].id;
      await client.query(
        `INSERT INTO digital_products
           (product_id, digital_category, delivery_mode, s3_object_key, file_sha256, file_size_bytes, max_downloads)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          productId,
          dto.digitalCategory,
          dto.deliveryMode,
          s3ObjectKey,
          fileSha256,
          fileSizeBytes,
          dto.maxDownloads ?? 5,
        ]
      );
      return productId;
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'product.digital_created',
      resourceType: 'products',
      resourceId: id,
      afterState: { sku: dto.sku, digitalCategory: dto.digitalCategory, deliveryMode: dto.deliveryMode, fileSha256 },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id, sku: dto.sku, slug: dto.slug.trim().toLowerCase(), fileSha256 };
  }

  async createService(dto: CreateServiceDto, req: AuthenticatedAdminRequest) {
    const combinedText = `${dto.titleAr} ${dto.titleEn} ${dto.titleFr} ${dto.descriptionAr} ${dto.descriptionEn}`;
    for (const pattern of PROHIBITED_SERVICE_PATTERNS) {
      if (pattern.test(combinedText)) {
        throw new BadRequestException({
          code: 'PROHIBITED_SERVICE_POLICY_VIOLATION',
          message:
            'Fake engagement, bot followers/likes/views, and platform manipulation services are strictly prohibited under QashFlow V2 compliance policy.',
        });
      }
    }
    if (dto.sellingPriceMinor <= dto.providerCostMinor) {
      throw new BadRequestException({ code: 'INVALID_PRICING', message: 'Selling price must exceed provider cost' });
    }
    const margin = dto.sellingPriceMinor - dto.providerCostMinor;
    if (dto.affiliateCommissionMinor >= margin) {
      throw new BadRequestException({
        code: 'COMMISSION_EXCEEDS_MARGIN',
        message: 'Affiliate commission must be strictly less than service profit margin',
      });
    }

    const complianceApproved = dto.complianceApproved === true;
    const isActive = complianceApproved;

    const res = await this.db.query<{ id: string }>(
      `INSERT INTO services
         (slug, supplier_id, category_id, title_ar, title_en, title_fr,
          description_ar, description_en, description_fr,
          provider_cost_minor, selling_price_minor, affiliate_commission_minor,
          delivery_time_hours, brief_schema, compliance_approved, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16)
       RETURNING id`,
      [
        dto.slug.trim().toLowerCase(),
        dto.supplierId,
        dto.categoryId,
        dto.titleAr.trim(),
        dto.titleEn.trim(),
        dto.titleFr.trim(),
        dto.descriptionAr.trim(),
        dto.descriptionEn.trim(),
        dto.descriptionFr.trim(),
        dto.providerCostMinor,
        dto.sellingPriceMinor,
        dto.affiliateCommissionMinor,
        dto.deliveryTimeHours,
        JSON.stringify(dto.briefSchema || []),
        complianceApproved,
        isActive,
      ]
    );
    const id = res.rows[0].id;
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'service.created',
      resourceType: 'services',
      resourceId: id,
      afterState: { slug: dto.slug, complianceApproved, isActive },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id, slug: dto.slug.trim().toLowerCase(), complianceApproved, isActive };
  }

  async updateProductStatus(
    productId: string,
    status: 'draft' | 'active' | 'paused' | 'archived',
    req: AuthenticatedAdminRequest
  ) {
    const before = await this.db.query<{ status: string }>('SELECT status FROM products WHERE id = $1', [productId]);
    if (!before.rowCount) {
      throw new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'Product not found' });
    }
    await this.db.query('UPDATE products SET status = $2, updated_at = now() WHERE id = $1', [productId, status]);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'product.status_updated',
      resourceType: 'products',
      resourceId: productId,
      beforeState: before.rows[0],
      afterState: { status },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: productId, status };
  }
}

@Controller('catalog')
export class PublicCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('categories')
  categories(@Query('type') type?: string) {
    return this.catalog.listCategories(type);
  }

  @Get('physical')
  physical(
    @Query('country') country?: string,
    @Query('currency') currency?: string,
    @Query('lang') lang?: LanguageCode,
    @Query('q') q?: string
  ) {
    return this.catalog.listProducts({
      productType: 'physical',
      countryCode: country,
      currencyCode: currency,
      lang,
      search: q,
    });
  }

  @Get('digital')
  digital(
    @Query('country') country?: string,
    @Query('currency') currency?: string,
    @Query('lang') lang?: LanguageCode,
    @Query('q') q?: string
  ) {
    return this.catalog.listProducts({
      productType: 'digital',
      countryCode: country,
      currencyCode: currency,
      lang,
      search: q,
    });
  }

  @Get('services')
  services(
    @Query('country') country?: string,
    @Query('currency') currency?: string,
    @Query('lang') lang?: LanguageCode
  ) {
    return this.catalog.listServices({
      countryCode: country,
      currencyCode: currency,
      lang,
    });
  }
}

@Controller('admin')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('products/physical')
  @RequirePermissions(ADMIN_PERMISSIONS.PRODUCTS_READ)
  listPhysical() {
    return this.catalog.listProducts({ productType: 'physical', includeAllStatuses: true });
  }

  @Post('products/physical')
  @RequirePermissions(ADMIN_PERMISSIONS.PRODUCTS_WRITE)
  createPhysical(@Body() dto: CreatePhysicalProductDto, @Req() req: AuthenticatedAdminRequest) {
    return this.catalog.createPhysicalProduct(dto, req);
  }

  @Get('products/digital')
  @RequirePermissions(ADMIN_PERMISSIONS.PRODUCTS_READ)
  listDigital() {
    return this.catalog.listProducts({ productType: 'digital', includeAllStatuses: true });
  }

  @Post('products/digital')
  @RequirePermissions(ADMIN_PERMISSIONS.PRODUCTS_WRITE)
  createDigital(@Body() dto: CreateDigitalProductDto, @Req() req: AuthenticatedAdminRequest) {
    return this.catalog.createDigitalProduct(dto, req);
  }

  @Patch('products/:id/status')
  @RequirePermissions(ADMIN_PERMISSIONS.PRODUCTS_WRITE)
  updateStatus(
    @Param('id') id: string,
    @Body() body: { status: 'draft' | 'active' | 'paused' | 'archived' },
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.catalog.updateProductStatus(id, body.status, req);
  }

  @Get('services')
  @RequirePermissions(ADMIN_PERMISSIONS.SERVICES_READ)
  listServices() {
    return this.catalog.listServices({ includeUnapproved: true });
  }

  @Post('services')
  @RequirePermissions(ADMIN_PERMISSIONS.SERVICES_WRITE)
  createService(@Body() dto: CreateServiceDto, @Req() req: AuthenticatedAdminRequest) {
    return this.catalog.createService(dto, req);
  }
}

@Module({
  imports: [GeoModule, AdminModule],
  controllers: [PublicCatalogController, AdminCatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
