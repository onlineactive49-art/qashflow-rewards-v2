import { Controller, Get, Headers, Injectable, Module, NotFoundException, Query } from '@nestjs/common';
import type { CountryDto, CurrencyDto } from '@qashflow/shared';
import { ENV } from '../../common/config/env';
import { DatabaseService } from '../../common/db/database.module';
import { RedisService } from '../../common/redis/redis.module';

const CACHE_COUNTRIES = 'geo:countries:v1';
const CACHE_CURRENCIES = 'geo:currencies:v1';

@Injectable()
export class GeoService {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService
  ) {}

  async listCurrencies(includeInactive = false): Promise<CurrencyDto[]> {
    if (!includeInactive) {
      const cached = await this.redis.getJson<CurrencyDto[]>(CACHE_CURRENCIES);
      if (cached) return cached;
    }
    const res = await this.db.query<{
      code: string;
      name_ar: string;
      name_en: string;
      name_fr: string;
      symbol_ar: string;
      symbol_latin: string;
      decimal_places: number;
      rate_per_usd: string;
      is_active: boolean;
    }>(
      `SELECT code, name_ar, name_en, name_fr, symbol_ar, symbol_latin, decimal_places, rate_per_usd, is_active
       FROM currencies
       ${includeInactive ? '' : 'WHERE is_active = true'}
       ORDER BY code ASC`
    );

    const items: CurrencyDto[] = res.rows.map((r) => ({
      code: r.code.trim(),
      nameAr: r.name_ar,
      nameEn: r.name_en,
      nameFr: r.name_fr,
      symbolAr: r.symbol_ar,
      symbolLatin: r.symbol_latin,
      decimalPlaces: Number(r.decimal_places),
      ratePerUsd: Number(r.rate_per_usd),
      isActive: r.is_active,
    }));

    if (!includeInactive) {
      await this.redis.setJson(CACHE_CURRENCIES, items, 300);
    }
    return items;
  }

  async listCountries(includeInactive = false): Promise<CountryDto[]> {
    if (!includeInactive) {
      const cached = await this.redis.getJson<CountryDto[]>(CACHE_COUNTRIES);
      if (cached) return cached;
    }
    const res = await this.db.query<{
      code: string;
      name_ar: string;
      name_en: string;
      name_fr: string;
      default_currency_code: string;
      dial_code: string;
      is_active: boolean;
      cod_enabled: boolean;
      cpa_enabled: boolean;
      crypto_payout_allowed: boolean;
      min_withdrawal_minor: string;
      default_shipping_fee_minor: string;
    }>(
      `SELECT code, name_ar, name_en, name_fr, default_currency_code, dial_code, is_active,
              cod_enabled, cpa_enabled, crypto_payout_allowed, min_withdrawal_minor, default_shipping_fee_minor
       FROM countries
       ${includeInactive ? '' : 'WHERE is_active = true'}
       ORDER BY CASE WHEN code = 'TN' THEN 0 WHEN code = 'SA' THEN 1 ELSE 2 END, name_en ASC`
    );

    const items: CountryDto[] = res.rows.map((r) => ({
      code: r.code.trim(),
      nameAr: r.name_ar,
      nameEn: r.name_en,
      nameFr: r.name_fr,
      defaultCurrencyCode: r.default_currency_code.trim(),
      dialCode: r.dial_code,
      isActive: r.is_active,
      codEnabled: r.cod_enabled,
      cpaEnabled: r.cpa_enabled,
      cryptoPayoutAllowed: r.crypto_payout_allowed,
      minWithdrawalMinor: Number(r.min_withdrawal_minor),
      defaultShippingFeeMinor: Number(r.default_shipping_fee_minor),
    }));

    if (!includeInactive) {
      await this.redis.setJson(CACHE_COUNTRIES, items, 300);
    }
    return items;
  }

  async invalidateCache(): Promise<void> {
    await Promise.all([this.redis.del(CACHE_COUNTRIES), this.redis.del(CACHE_CURRENCIES)]);
  }

  async getCountryOrThrow(code: string): Promise<CountryDto> {
    const normalized = code.trim().toUpperCase();
    const list = await this.listCountries(true);
    const found = list.find((c) => c.code === normalized);
    if (!found) {
      throw new NotFoundException({ code: 'COUNTRY_NOT_FOUND', message: `Unknown country: ${normalized}` });
    }
    return found;
  }

  async getCurrencyOrDefault(code: string): Promise<CurrencyDto> {
    const normalized = code.trim().toUpperCase();
    const list = await this.listCurrencies(true);
    return (
      list.find((c) => c.code === normalized) ||
      list.find((c) => c.code === 'USD') || {
        code: 'USD',
        nameAr: 'دولار أمريكي',
        nameEn: 'US Dollar',
        nameFr: 'Dollar US',
        symbolAr: '$',
        symbolLatin: 'USD',
        decimalPlaces: 2,
        ratePerUsd: 1,
        isActive: true,
      }
    );
  }

  /**
   * Country Detection without Google Maps:
   * 1. Explicit query override (if valid active country)
   * 2. Edge CDN Geo headers (CF-IPCountry / X-AppEngine-Country / X-Country-Code)
   * 3. Accept-Language regional subtag (e.g. ar-TN, ar-SA, fr-MA)
   * 4. Platform default country (TN)
   */
  async detectCountry(params: {
    overrideCode?: string;
    cfCountry?: string;
    edgeCountry?: string;
    acceptLanguage?: string;
  }): Promise<{
    detectedBy: 'override' | 'edge_header' | 'accept_language' | 'default';
    country: CountryDto;
    currency: CurrencyDto;
  }> {
    const activeCountries = await this.listCountries(false);
    const byCode = new Map(activeCountries.map((c) => [c.code, c]));

    const tryPick = (raw?: string): CountryDto | undefined => {
      if (!raw) return undefined;
      const clean = raw.trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(clean) || clean === 'XX' || clean === 'T1') return undefined;
      return byCode.get(clean);
    };

    let detectedBy: 'override' | 'edge_header' | 'accept_language' | 'default' = 'default';
    let picked = tryPick(params.overrideCode);
    if (picked) {
      detectedBy = 'override';
    } else {
      picked = tryPick(params.cfCountry) || tryPick(params.edgeCountry);
      if (picked) {
        detectedBy = 'edge_header';
      } else if (params.acceptLanguage) {
        const match = params.acceptLanguage.match(/[a-z]{2}-([A-Z]{2})/);
        if (match?.[1]) {
          picked = tryPick(match[1]);
          if (picked) detectedBy = 'accept_language';
        }
      }
    }

    const country = picked || byCode.get(ENV.DEFAULT_COUNTRY_CODE) || activeCountries[0];
    const currency = await this.getCurrencyOrDefault(country.defaultCurrencyCode);
    return { detectedBy, country, currency };
  }
}

@Controller('geo')
export class GeoController {
  constructor(private readonly geo: GeoService) {}

  @Get('detect')
  detect(
    @Query('country') country: string | undefined,
    @Headers('cf-ipcountry') cfCountry: string | undefined,
    @Headers('x-country-code') xCountry: string | undefined,
    @Headers('x-appengine-country') gaeCountry: string | undefined,
    @Headers('accept-language') acceptLanguage: string | undefined
  ) {
    return this.geo.detectCountry({
      overrideCode: country,
      cfCountry,
      edgeCountry: xCountry || gaeCountry,
      acceptLanguage,
    });
  }

  @Get('countries')
  listCountries() {
    return this.geo.listCountries(false);
  }

  @Get('currencies')
  listCurrencies() {
    return this.geo.listCurrencies(false);
  }
}

@Module({
  controllers: [GeoController],
  providers: [GeoService],
  exports: [GeoService],
})
export class GeoModule {}
