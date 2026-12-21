import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { DatabaseService } from '../../common/db/database.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import { LedgerModule, LedgerService } from '../ledger/ledger.module';
import { UserAuthGuard, type AuthenticatedUserRequest } from '../auth/auth.guards';

class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  fullName?: string;

  @IsOptional()
  @IsIn(['ar', 'fr', 'en'])
  languageCode?: 'ar' | 'fr' | 'en';

  @IsOptional()
  @IsString()
  @Length(2, 2)
  countryCode?: string;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  preferredCurrencyCode?: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  city?: string;

  @IsOptional()
  @Matches(/^[a-z0-9-]{3,40}$/)
  storefrontSlug?: string;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly geo: GeoService,
    private readonly ledger: LedgerService
  ) {}

  async getProfile(userId: string) {
    const res = await this.db.query<{
      id: string;
      email: string;
      phone: string | null;
      status: string;
      referral_code: string;
      risk_score: number;
      created_at: Date;
      full_name: string;
      language_code: string;
      country_code: string;
      preferred_currency_code: string;
      city: string | null;
      kyc_status: string;
      storefront_slug: string | null;
    }>(
      `SELECT u.id, u.email, u.phone, u.status, u.referral_code, u.risk_score, u.created_at,
              p.full_name, p.language_code, p.country_code, p.preferred_currency_code,
              p.city, p.kyc_status, p.storefront_slug
       FROM users u
       JOIN user_profiles p ON p.user_id = u.id
       WHERE u.id = $1`,
      [userId]
    );
    const row = res.rows[0];
    if (!row) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User profile not found' });

    const country = await this.geo.getCountryOrThrow(row.country_code.trim());
    const currency = await this.geo.getCurrencyOrDefault(row.preferred_currency_code.trim());

    return {
      id: row.id,
      email: row.email,
      phone: row.phone,
      status: row.status,
      referralCode: row.referral_code,
      riskScore: Number(row.risk_score),
      fullName: row.full_name,
      languageCode: row.language_code.trim(),
      countryCode: country.code,
      preferredCurrencyCode: currency.code,
      city: row.city,
      kycStatus: row.kyc_status,
      storefrontSlug: row.storefront_slug,
      country,
      currency,
      createdAt: row.created_at.toISOString(),
    };
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const updates: string[] = [];
    const values: unknown[] = [userId];

    if (dto.fullName !== undefined) {
      values.push(dto.fullName.trim());
      updates.push(`full_name = $${values.length}`);
    }
    if (dto.languageCode !== undefined) {
      values.push(dto.languageCode);
      updates.push(`language_code = $${values.length}`);
    }
    if (dto.countryCode !== undefined) {
      const country = await this.geo.getCountryOrThrow(dto.countryCode);
      values.push(country.code);
      updates.push(`country_code = $${values.length}`);
      if (dto.preferredCurrencyCode === undefined) {
        values.push(country.defaultCurrencyCode);
        updates.push(`preferred_currency_code = $${values.length}`);
      }
    }
    if (dto.preferredCurrencyCode !== undefined) {
      const curr = await this.geo.getCurrencyOrDefault(dto.preferredCurrencyCode);
      values.push(curr.code);
      updates.push(`preferred_currency_code = $${values.length}`);
    }
    if (dto.city !== undefined) {
      values.push(dto.city.trim());
      updates.push(`city = $${values.length}`);
    }
    if (dto.storefrontSlug !== undefined) {
      values.push(dto.storefrontSlug.trim().toLowerCase());
      updates.push(`storefront_slug = $${values.length}`);
    }

    if (updates.length > 0) {
      updates.push('updated_at = now()');
      await this.db.query(`UPDATE user_profiles SET ${updates.join(', ')} WHERE user_id = $1`, values);
    }

    return this.getProfile(userId);
  }

  async getHomeDashboard(userId: string) {
    const [profile, wallet, txEnvelope, statsRes] = await Promise.all([
      this.getProfile(userId),
      this.ledger.getWalletSummary(userId),
      this.ledger.listUserTransactions(userId, 1, 8),
      this.db.query<{
        orders_count: string;
        referrals_count: string;
        product_earnings_minor: string;
        cpa_earnings_minor: string;
        service_earnings_minor: string;
      }>(
        `SELECT
           (SELECT COUNT(*) FROM orders WHERE affiliate_user_id = $1) AS orders_count,
           (SELECT COUNT(*) FROM referrals WHERE ancestor_user_id = $1) AS referrals_count,
           COALESCE((SELECT SUM(amount_minor) FROM affiliate_commissions ac JOIN orders o ON o.id = ac.order_id WHERE ac.user_id = $1 AND ac.status = 'available' AND o.order_type IN ('physical','digital')), 0) AS product_earnings_minor,
           COALESCE((SELECT SUM(user_reward_minor) FROM cpa_conversions WHERE user_id = $1 AND status = 'approved'), 0) AS cpa_earnings_minor,
           COALESCE((SELECT SUM(amount_minor) FROM affiliate_commissions ac JOIN orders o ON o.id = ac.order_id WHERE ac.user_id = $1 AND ac.status = 'available' AND o.order_type = 'service'), 0) AS service_earnings_minor`,
        [userId]
      ),
    ]);

    const recRes = await this.db.query<{
      id: string;
      slug: string;
      product_type: string;
      title_ar: string;
      title_en: string;
      title_fr: string;
      selling_price_minor: string;
      affiliate_commission_type: string;
      affiliate_commission_value: string;
      cod_allowed: boolean;
    }>(
      `SELECT p.id, p.slug, p.product_type, p.title_ar, p.title_en, p.title_fr,
              p.selling_price_minor, p.affiliate_commission_type, p.affiliate_commission_value, p.cod_allowed
       FROM products p
       JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.status = 'active' AND s.approval_status = 'approved'
       ORDER BY p.created_at DESC
       LIMIT 4`
    );

    const s = statsRes.rows[0];
    return {
      profile,
      wallet,
      kpis: {
        availableMinor: wallet.availableMinor,
        pendingMinor: wallet.pendingMinor,
        reversedMinor: wallet.reversedMinor,
        pointsBalance: wallet.pointsBalance,
        productEarningsMinor: Number(s?.product_earnings_minor || 0),
        cpaEarningsMinor: Number(s?.cpa_earnings_minor || 0),
        serviceEarningsMinor: Number(s?.service_earnings_minor || 0),
        ordersCount: Number(s?.orders_count || 0),
        referralsCount: Number(s?.referrals_count || 0),
      },
      recentTransactions: txEnvelope.data,
      recommendedProducts: recRes.rows.map((p) => {
        const price = Number(p.selling_price_minor);
        const comm =
          p.affiliate_commission_type === 'percent'
            ? Math.round((price * Number(p.affiliate_commission_value)) / 100)
            : Number(p.affiliate_commission_value);
        return {
          id: p.id,
          slug: p.slug,
          productType: p.product_type,
          titleAr: p.title_ar,
          titleEn: p.title_en,
          titleFr: p.title_fr,
          sellingPriceMinor: price,
          sellerCommissionMinor: comm,
          codAllowed: p.cod_allowed,
        };
      }),
    };
  }
}

@Controller()
@UseGuards(UserAuthGuard)
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('me/profile')
  getProfile(@Req() req: AuthenticatedUserRequest) {
    return this.users.getProfile(req.authUser.userId);
  }

  @Patch('me/profile')
  updateProfile(@Req() req: AuthenticatedUserRequest, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(req.authUser.userId, dto);
  }

  @Get('dashboard/home')
  getHome(@Req() req: AuthenticatedUserRequest) {
    return this.users.getHomeDashboard(req.authUser.userId);
  }
}

@Module({
  imports: [GeoModule, LedgerModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
