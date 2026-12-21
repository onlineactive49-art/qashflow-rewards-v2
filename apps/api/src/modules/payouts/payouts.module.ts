import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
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
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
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
import { IdempotencyService } from '../../common/idempotency/idempotency.module';
import { AdminModule, AuditLogService } from '../admin/admin.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  UserAuthGuard,
  type AuthenticatedAdminRequest,
  type AuthenticatedUserRequest,
} from '../auth/auth.guards';
import { FraudEngineService } from '../fraud/fraud.module';
import { GeoModule, GeoService } from '../geo/geo.module';
import { LedgerModule, LedgerService } from '../ledger/ledger.module';
import { NotificationsService } from '../notifications/notifications.module';

class CreatePaymentProviderDto {
  @IsString()
  @Length(2, 40)
  code!: string;

  @IsString()
  @Length(2, 80)
  displayNameAr!: string;

  @IsString()
  @Length(2, 80)
  displayNameEn!: string;

  @IsString()
  @Length(2, 80)
  displayNameFr!: string;

  @IsIn(['payin', 'payout', 'both'])
  direction!: 'payin' | 'payout' | 'both';

  @IsIn(['manual_bank_payout_v1', 'licensed_psp_rest_v1', 'licensed_crypto_payout_v1'])
  adapterKey!: 'manual_bank_payout_v1' | 'licensed_psp_rest_v1' | 'licensed_crypto_payout_v1';

  @IsArray()
  @IsString({ each: true })
  supportedCountries!: string[];

  @IsArray()
  @IsString({ each: true })
  supportedCurrencies!: string[];

  @IsInt()
  @Min(0)
  feeFixedMinor!: number;

  @IsNumber()
  @Min(0)
  @Max(25)
  feePercent!: number;

  @IsInt()
  @Min(100)
  minAmountMinor!: number;

  @IsInt()
  @Min(100)
  maxAmountMinor!: number;

  @IsOptional()
  @IsObject()
  config?: Record<string, string>;

  @IsOptional()
  @IsBoolean()
  complianceVerified?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

class UpdatePaymentProviderDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supportedCountries?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  feeFixedMinor?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(25)
  feePercent?: number;

  @IsOptional()
  @IsInt()
  @Min(100)
  minAmountMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(100)
  maxAmountMinor?: number;

  @IsOptional()
  @IsBoolean()
  complianceVerified?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsObject()
  config?: Record<string, string>;
}

class RequestWithdrawalDto {
  @IsUUID()
  paymentProviderId!: string;

  @IsInt()
  @Min(100)
  amountMinor!: number;

  @IsString()
  @Length(4, 160)
  destination!: string;
}

class SettlePayoutDto {
  @IsString()
  @Length(3, 128)
  externalPayoutRef!: string;

  @IsOptional()
  @IsString()
  @Length(2, 300)
  reviewNote?: string;
}

class RejectPayoutDto {
  @IsString()
  @Length(3, 300)
  reviewNote!: string;
}

function maskDestination(raw: string): string {
  const clean = raw.trim();
  if (clean.length <= 4) return '****';
  if (clean.length <= 8) return `${clean.slice(0, 2)}****${clean.slice(-2)}`;
  return `${clean.slice(0, 3)}****${clean.slice(-4)}`;
}

function isCryptoProvider(adapterKey: string, code: string): boolean {
  return adapterKey === 'licensed_crypto_payout_v1' || /usdt|crypto|trc20|erc20/i.test(code);
}

@Injectable()
export class PayoutsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly geo: GeoService,
    private readonly cryptoService: CryptoService,
    private readonly idempotency: IdempotencyService,
    private readonly ledger: LedgerService,
    private readonly fraud: FraudEngineService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditLogService
  ) {}

  async listProvidersAdmin() {
    const res = await this.db.query<{
      id: string;
      code: string;
      display_name_ar: string;
      display_name_en: string;
      display_name_fr: string;
      direction: string;
      adapter_key: string;
      supported_countries: string[];
      supported_currencies: string[];
      fee_fixed_minor: string;
      fee_percent: string;
      min_amount_minor: string;
      max_amount_minor: string;
      config_encrypted: string | null;
      compliance_verified: boolean;
      is_active: boolean;
      updated_at: Date;
    }>(`SELECT * FROM payment_providers ORDER BY code ASC`);

    return res.rows.map((r) => ({
      id: r.id,
      code: r.code,
      displayNameAr: r.display_name_ar,
      displayNameEn: r.display_name_en,
      displayNameFr: r.display_name_fr,
      direction: r.direction,
      adapterKey: r.adapter_key,
      isCrypto: isCryptoProvider(r.adapter_key, r.code),
      supportedCountries: (r.supported_countries || []).map((c) => c.trim()),
      supportedCurrencies: (r.supported_currencies || []).map((c) => c.trim()),
      feeFixedMinor: Number(r.fee_fixed_minor),
      feePercent: Number(r.fee_percent),
      minAmountMinor: Number(r.min_amount_minor),
      maxAmountMinor: Number(r.max_amount_minor),
      hasEncryptedConfig: Boolean(r.config_encrypted),
      complianceVerified: r.compliance_verified,
      isActive: r.is_active,
      updatedAt: r.updated_at.toISOString(),
    }));
  }

  async createProvider(dto: CreatePaymentProviderDto, req: AuthenticatedAdminRequest) {
    if (dto.maxAmountMinor < dto.minAmountMinor) {
      throw new BadRequestException({ code: 'INVALID_LIMITS', message: 'maxAmountMinor must be >= minAmountMinor' });
    }
    const verified = dto.complianceVerified === true;
    const active = dto.isActive === true;
    if (active && !verified) {
      throw new BadRequestException({
        code: 'PAYMENT_COMPLIANCE_VERIFICATION_REQUIRED',
        message: 'A payment provider cannot be activated before legal & merchant compliance verification.',
      });
    }

    const countries = Array.from(
      new Set(dto.supportedCountries.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))
    );
    const currencies = Array.from(
      new Set(dto.supportedCurrencies.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c)))
    );
    if (countries.length === 0 || currencies.length === 0) {
      throw new BadRequestException({
        code: 'COUNTRIES_AND_CURRENCIES_REQUIRED',
        message: 'At least one ISO-2 country and ISO-3 currency are required',
      });
    }

    const configEnc = dto.config ? this.cryptoService.encryptSecret(JSON.stringify(dto.config)) : null;
    const cleanCode = dto.code.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');

    const res = await this.db.query<{ id: string }>(
      `INSERT INTO payment_providers
         (code, display_name_ar, display_name_en, display_name_fr, direction, adapter_key,
          supported_countries, supported_currencies, fee_fixed_minor, fee_percent,
          min_amount_minor, max_amount_minor, config_encrypted, compliance_verified, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [
        cleanCode,
        dto.displayNameAr.trim(),
        dto.displayNameEn.trim(),
        dto.displayNameFr.trim(),
        dto.direction,
        dto.adapterKey,
        countries,
        currencies,
        dto.feeFixedMinor,
        dto.feePercent,
        dto.minAmountMinor,
        dto.maxAmountMinor,
        configEnc,
        verified,
        active,
      ]
    );

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'payment_provider.created',
      resourceType: 'payment_providers',
      resourceId: res.rows[0].id,
      afterState: { code: cleanCode, adapterKey: dto.adapterKey, complianceVerified: verified, isActive: active },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: res.rows[0].id, code: cleanCode, complianceVerified: verified, isActive: active };
  }

  async updateProvider(providerId: string, dto: UpdatePaymentProviderDto, req: AuthenticatedAdminRequest) {
    const curRes = await this.db.query<{ compliance_verified: boolean; is_active: boolean }>(
      `SELECT compliance_verified, is_active FROM payment_providers WHERE id = $1`,
      [providerId]
    );
    if (!curRes.rowCount) {
      throw new NotFoundException({ code: 'PAYMENT_PROVIDER_NOT_FOUND', message: 'Payment provider not found' });
    }
    const nextVerified = dto.complianceVerified ?? curRes.rows[0].compliance_verified;
    const nextActive = dto.isActive ?? curRes.rows[0].is_active;
    if (nextActive && !nextVerified) {
      throw new BadRequestException({
        code: 'PAYMENT_COMPLIANCE_VERIFICATION_REQUIRED',
        message: 'Cannot activate payment provider until compliance_verified=true',
      });
    }

    const updates: string[] = [];
    const params: unknown[] = [providerId];
    if (dto.supportedCountries !== undefined) {
      params.push(dto.supportedCountries.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)));
      updates.push(`supported_countries = $${params.length}`);
    }
    if (dto.feeFixedMinor !== undefined) {
      params.push(dto.feeFixedMinor);
      updates.push(`fee_fixed_minor = $${params.length}`);
    }
    if (dto.feePercent !== undefined) {
      params.push(dto.feePercent);
      updates.push(`fee_percent = $${params.length}`);
    }
    if (dto.minAmountMinor !== undefined) {
      params.push(dto.minAmountMinor);
      updates.push(`min_amount_minor = $${params.length}`);
    }
    if (dto.maxAmountMinor !== undefined) {
      params.push(dto.maxAmountMinor);
      updates.push(`max_amount_minor = $${params.length}`);
    }
    if (dto.complianceVerified !== undefined) {
      params.push(dto.complianceVerified);
      updates.push(`compliance_verified = $${params.length}`);
    }
    if (dto.isActive !== undefined) {
      params.push(dto.isActive);
      updates.push(`is_active = $${params.length}`);
    }
    if (dto.config !== undefined) {
      params.push(this.cryptoService.encryptSecret(JSON.stringify(dto.config)));
      updates.push(`config_encrypted = $${params.length}`);
    }

    if (updates.length > 0) {
      updates.push('updated_at = now()');
      await this.db.query(`UPDATE payment_providers SET ${updates.join(', ')} WHERE id = $1`, params);
    }

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'payment_provider.updated',
      resourceType: 'payment_providers',
      resourceId: providerId,
      afterState: { complianceVerified: nextVerified, isActive: nextActive },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: providerId, complianceVerified: nextVerified, isActive: nextActive };
  }

  async testProviderConnection(providerId: string) {
    const res = await this.db.query<{ adapter_key: string; config_encrypted: string | null }>(
      `SELECT adapter_key, config_encrypted FROM payment_providers WHERE id = $1`,
      [providerId]
    );
    const row = res.rows[0];
    if (!row) throw new NotFoundException({ code: 'PAYMENT_PROVIDER_NOT_FOUND', message: 'Payment provider not found' });

    if (row.adapter_key === 'manual_bank_payout_v1') {
      return {
        ok: true,
        adapterKey: row.adapter_key,
        message: 'Manual licensed merchant bank/postal settlement workflow configured (no remote API required).',
      };
    }
    if (!row.config_encrypted) {
      return { ok: false, adapterKey: row.adapter_key, message: 'No encrypted API credentials configured yet.' };
    }
    const cfg = JSON.parse(this.cryptoService.decryptSecret(row.config_encrypted)) as Record<string, string>;
    const baseUrl = cfg.baseUrl || '';
    try {
      const parsed = new URL(baseUrl);
      const host = parsed.hostname.toLowerCase();
      if (
        parsed.protocol !== 'https:' ||
        host === 'localhost' ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host === '169.254.169.254' ||
        host.endsWith('.internal')
      ) {
        return { ok: false, adapterKey: row.adapter_key, message: 'Blocked non-HTTPS or private/metadata host (SSRF guard).' };
      }
      const resp = await fetch(baseUrl, { method: 'GET', signal: AbortSignal.timeout(6000) });
      return { ok: resp.ok, adapterKey: row.adapter_key, message: `PSP returned HTTP ${resp.status}` };
    } catch (err) {
      return {
        ok: false,
        adapterKey: row.adapter_key,
        message: err instanceof Error ? err.message : 'PSP connection check failed',
      };
    }
  }

  /**
   * Lists payout providers legally available for the authenticated user's country.
   * Automatically filters out crypto providers unless countries.crypto_payout_allowed = true.
   */
  async listAvailableProvidersForUser(userId: string) {
    const profRes = await this.db.query<{
      country_code: string;
      preferred_currency_code: string;
      language_code: string;
    }>(`SELECT country_code, preferred_currency_code, language_code FROM user_profiles WHERE user_id = $1`, [userId]);
    const prof = profRes.rows[0];
    if (!prof) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User profile not found' });

    const country = await this.geo.getCountryOrThrow(prof.country_code.trim());
    const curr = await this.geo.getCurrencyOrDefault(prof.preferred_currency_code.trim());
    const lang = (prof.language_code.trim() as LanguageCode) || 'ar';
    const fmt = (m: number) => convertUsdMinorToDisplay(m, curr, lang).formatted;

    const res = await this.db.query<{
      id: string;
      code: string;
      display_name_ar: string;
      display_name_en: string;
      display_name_fr: string;
      adapter_key: string;
      fee_fixed_minor: string;
      fee_percent: string;
      min_amount_minor: string;
      max_amount_minor: string;
    }>(
      `SELECT id, code, display_name_ar, display_name_en, display_name_fr, adapter_key,
              fee_fixed_minor, fee_percent, min_amount_minor, max_amount_minor
       FROM payment_providers
       WHERE is_active = true
         AND compliance_verified = true
         AND direction IN ('payout','both')
         AND $1::char(2) = ANY(supported_countries)
       ORDER BY fee_fixed_minor ASC, code ASC`,
      [country.code]
    );

    const eligible = res.rows.filter(
      (p) => !isCryptoProvider(p.adapter_key, p.code) || country.cryptoPayoutAllowed
    );

    return {
      countryCode: country.code,
      currencyCode: curr.code,
      countryMinWithdrawalMinor: country.minWithdrawalMinor,
      countryMinWithdrawalFormatted: fmt(country.minWithdrawalMinor),
      cryptoPayoutAllowed: country.cryptoPayoutAllowed,
      providers: eligible.map((p) => {
        const effMin = Math.max(country.minWithdrawalMinor, Number(p.min_amount_minor));
        const maxAmt = Number(p.max_amount_minor);
        const feeFix = Number(p.fee_fixed_minor);
        return {
          id: p.id,
          code: p.code,
          displayNameAr: p.display_name_ar,
          displayNameEn: p.display_name_en,
          displayNameFr: p.display_name_fr,
          adapterKey: p.adapter_key,
          feeFixedMinor: feeFix,
          feeFixedFormatted: fmt(feeFix),
          feePercent: Number(p.fee_percent),
          effectiveMinMinor: effMin,
          effectiveMinFormatted: fmt(effMin),
          maxAmountMinor: maxAmt,
          maxAmountFormatted: fmt(maxAmt),
        };
      }),
    };
  }

  /**
   * Creates a withdrawal request:
   * - Validates country eligibility, legal crypto gate, min/max limits, fees, and Idempotency-Key
   * - Evaluates multi-signal Withdrawal Risk via FraudEngineService
   * - Atomically holds funds in Double-Entry Ledger (Available -> PAYOUT_CLEARING + WITHDRAWAL_FEES)
   * - Prevents concurrent/duplicate open withdrawals via partial unique index + lock
   */
  async requestWithdrawal(userId: string, dto: RequestWithdrawalDto, idempotencyKey: string) {
    if (!idempotencyKey?.trim()) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Idempotency-Key header is required' });
    }

    const profRes = await this.db.query<{ country_code: string; preferred_currency_code: string }>(
      `SELECT country_code, preferred_currency_code FROM user_profiles WHERE user_id = $1`,
      [userId]
    );
    const prof = profRes.rows[0];
    if (!prof) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User profile not found' });

    const country = await this.geo.getCountryOrThrow(prof.country_code.trim());
    const curr = await this.geo.getCurrencyOrDefault(prof.preferred_currency_code.trim());

    const provRes = await this.db.query<{
      id: string;
      code: string;
      direction: string;
      adapter_key: string;
      supported_countries: string[];
      fee_fixed_minor: string;
      fee_percent: string;
      min_amount_minor: string;
      max_amount_minor: string;
      compliance_verified: boolean;
      is_active: boolean;
    }>(`SELECT * FROM payment_providers WHERE id = $1`, [dto.paymentProviderId]);
    const prov = provRes.rows[0];

    if (!prov || !prov.is_active || !prov.compliance_verified || !['payout', 'both'].includes(prov.direction)) {
      throw new BadRequestException({
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        message: 'Selected payout method is inactive or not compliance-verified',
      });
    }

    const supported = (prov.supported_countries || []).map((c) => c.trim().toUpperCase());
    if (!supported.includes(country.code)) {
      throw new BadRequestException({
        code: 'PROVIDER_UNSUPPORTED_IN_COUNTRY',
        message: `Payout provider ${prov.code} is not available in ${country.code}`,
      });
    }

    // Strict Regulatory Crypto Gate
    if (isCryptoProvider(prov.adapter_key, prov.code) && !country.cryptoPayoutAllowed) {
      throw new ForbiddenException({
        code: 'CRYPTO_PAYOUT_PROHIBITED_IN_COUNTRY',
        message: `Crypto payouts are legally disabled in ${country.code}`,
      });
    }

    const effectiveMin = Math.max(country.minWithdrawalMinor, Number(prov.min_amount_minor));
    const maxAmt = Number(prov.max_amount_minor);
    if (dto.amountMinor < effectiveMin) {
      throw new BadRequestException({
        code: 'BELOW_MIN_WITHDRAWAL',
        message: `Minimum withdrawal is ${(effectiveMin / 100).toFixed(2)} USD equivalent`,
      });
    }
    if (dto.amountMinor > maxAmt) {
      throw new BadRequestException({
        code: 'EXCEEDS_MAX_WITHDRAWAL',
        message: `Maximum single withdrawal is ${(maxAmt / 100).toFixed(2)} USD equivalent`,
      });
    }

    const feeFixed = Number(prov.fee_fixed_minor);
    const feePct = Number(prov.fee_percent);
    const feeAmountMinor = feeFixed + Math.round((dto.amountMinor * feePct) / 100);
    const netPayoutMinor = dto.amountMinor - feeAmountMinor;
    if (netPayoutMinor <= 0) {
      throw new BadRequestException({ code: 'FEE_EXCEEDS_AMOUNT', message: 'Net payout after fees must be positive' });
    }

    // Withdrawal Risk Assessment
    const risk = await this.fraud.assessWithdrawalRisk(userId, dto.amountMinor);
    if (risk.decision === 'blocked') {
      throw new ForbiddenException({
        code: 'PAYOUT_BLOCKED_BY_RISK_ENGINE',
        message: `Withdrawal blocked pending risk clearance (${risk.reasons.join(', ')})`,
      });
    }
    const initialStatus = risk.decision === 'risk_review_required' ? 'risk_review' : 'pending';

    const destEncrypted = this.cryptoService.encryptSecret(dto.destination.trim());
    const destMasked = maskDestination(dto.destination);

    const outcome = await this.db.withTransaction(async (client) => {
      const idem = await this.idempotency.reserveOrReplay<Record<string, unknown>>(client, {
        key: idempotencyKey,
        scope: 'payouts:request',
        actorId: userId,
        payload: { paymentProviderId: dto.paymentProviderId, amountMinor: dto.amountMinor, destinationMasked: destMasked },
      });
      if (idem.replay && idem.responseBody) {
        return { ...idem.responseBody, replayed: true };
      }

      // Guard single open withdrawal per user
      const open = await client.query<{ id: string }>(
        `SELECT id FROM payout_requests WHERE user_id = $1 AND status IN ('pending','risk_review','processing') FOR UPDATE`,
        [userId]
      );
      if (open.rowCount && open.rowCount > 0) {
        throw new ConflictException({
          code: 'OPEN_PAYOUT_ALREADY_EXISTS',
          message: 'You already have an open withdrawal request awaiting processing',
        });
      }

      const walletId = await this.ledger.ensureUserWalletAndAccounts(client, userId);

      // Atomic Double-Entry Hold
      const lines: Array<{ accountCode: string; direction: 'debit' | 'credit'; amountMinor: number }> = [
        { accountCode: this.ledger.userAccountCode(userId, 'AVAILABLE'), direction: 'debit', amountMinor: dto.amountMinor },
        { accountCode: 'SYS:PAYOUT_CLEARING:USD', direction: 'credit', amountMinor: netPayoutMinor },
      ];
      if (feeAmountMinor > 0) {
        lines.push({ accountCode: 'SYS:WITHDRAWAL_FEES:USD', direction: 'credit', amountMinor: feeAmountMinor });
      }

      const holdTx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `payout_hold:${idempotencyKey.trim()}`,
        scope: 'ledger:payout_hold',
        userId,
        txType: 'payout_request',
        status: 'pending',
        referenceType: 'payout_request',
        description: `Withdrawal hold via ${prov.code} (${destMasked})`,
        metadata: { providerCode: prov.code, feeAmountMinor, netPayoutMinor, riskDecision: risk.decision },
        lines,
      });

      const ins = await client.query<{ id: string; created_at: Date }>(
        `INSERT INTO payout_requests
           (idempotency_key, user_id, wallet_id, payment_provider_id, country_code,
            requested_amount_minor, fee_amount_minor, net_payout_minor, currency_code, fx_rate_snapshot,
            destination_encrypted, destination_masked, status, risk_score, ledger_hold_tx_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING id, created_at`,
        [
          idempotencyKey.trim(),
          userId,
          walletId,
          prov.id,
          country.code,
          dto.amountMinor,
          feeAmountMinor,
          netPayoutMinor,
          curr.code,
          curr.ratePerUsd,
          destEncrypted,
          destMasked,
          initialStatus,
          risk.riskScore,
          holdTx.transactionId,
        ]
      );

      const resp = {
        id: ins.rows[0].id,
        status: initialStatus,
        providerCode: prov.code,
        countryCode: country.code,
        currencyCode: curr.code,
        requestedAmountMinor: dto.amountMinor,
        feeAmountMinor,
        netPayoutMinor,
        destinationMasked: destMasked,
        riskScore: risk.riskScore,
        ledgerHoldTxId: holdTx.transactionId,
        createdAt: ins.rows[0].created_at.toISOString(),
      };

      await this.idempotency.saveResponse(client, idempotencyKey, 201, resp);
      return { ...resp, replayed: false };
    });

    if (!outcome.replayed) {
      await this.notifications
        .sendToUser({
          userId,
          category: 'payout',
          title: initialStatus === 'risk_review' ? 'طلب السحب قيد مراجعة المخاطر' : 'تم استلام طلب السحب بنجاح',
          body: `تم حجز ${(dto.amountMinor / 100).toFixed(2)} USD عبر ${prov.code} (${destMasked}).`,
        })
        .catch(() => {});
    }

    return outcome;
  }

  async listUserPayouts(userId: string) {
    const res = await this.db.query<{
      id: string;
      country_code: string;
      requested_amount_minor: string;
      fee_amount_minor: string;
      net_payout_minor: string;
      currency_code: string;
      fx_rate_snapshot: string;
      destination_masked: string;
      status: string;
      external_payout_ref: string | null;
      review_note: string | null;
      created_at: Date;
      processed_at: Date | null;
      provider_code: string;
      provider_name_ar: string;
      provider_name_en: string;
    }>(
      `SELECT pr.*, pp.code AS provider_code, pp.display_name_ar AS provider_name_ar, pp.display_name_en AS provider_name_en
       FROM payout_requests pr
       JOIN payment_providers pp ON pp.id = pr.payment_provider_id
       WHERE pr.user_id = $1
       ORDER BY pr.created_at DESC
       LIMIT 50`,
      [userId]
    );

    return res.rows.map((r) => ({
      id: r.id,
      providerCode: r.provider_code,
      providerNameAr: r.provider_name_ar,
      providerNameEn: r.provider_name_en,
      countryCode: r.country_code.trim(),
      currencyCode: r.currency_code.trim(),
      fxRateSnapshot: Number(r.fx_rate_snapshot),
      requestedAmountMinor: Number(r.requested_amount_minor),
      feeAmountMinor: Number(r.fee_amount_minor),
      netPayoutMinor: Number(r.net_payout_minor),
      destinationMasked: r.destination_masked,
      status: r.status,
      externalPayoutRef: r.external_payout_ref,
      reviewNote: r.review_note,
      createdAt: r.created_at.toISOString(),
      processedAt: r.processed_at?.toISOString() || null,
    }));
  }

  async getUserAccountStatement(userId: string) {
    const [wallet, txEnv, payouts] = await Promise.all([
      this.ledger.getWalletSummary(userId),
      this.ledger.listUserTransactions(userId, 1, 100),
      this.listUserPayouts(userId),
    ]);
    const totalPaidOutMinor = payouts
      .filter((p) => p.status === 'paid')
      .reduce((s, p) => s + p.netPayoutMinor, 0);

    return {
      generatedAt: new Date().toISOString(),
      wallet,
      summary: {
        transactionsCount: txEnv.meta.total,
        payoutsCount: payouts.length,
        totalPaidOutMinor,
      },
      transactions: txEnv.data,
      payouts,
    };
  }

  async listPayoutsAdmin(status?: string, countryCode?: string) {
    const params: unknown[] = [];
    const filters: string[] = [];
    if (status && status !== 'all') {
      params.push(status);
      filters.push(`pr.status = $${params.length}`);
    }
    if (countryCode && /^[A-Za-z]{2}$/.test(countryCode)) {
      params.push(countryCode.toUpperCase());
      filters.push(`pr.country_code = $${params.length}`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';

    const res = await this.db.query<{
      id: string;
      user_id: string;
      user_email: string;
      full_name: string;
      provider_code: string;
      provider_name_ar: string;
      country_code: string;
      currency_code: string;
      requested_amount_minor: string;
      fee_amount_minor: string;
      net_payout_minor: string;
      destination_masked: string;
      status: string;
      risk_score: number;
      external_payout_ref: string | null;
      review_note: string | null;
      created_at: Date;
      processed_at: Date | null;
    }>(
      `SELECT pr.*, u.email AS user_email, up.full_name,
              pp.code AS provider_code, pp.display_name_ar AS provider_name_ar
       FROM payout_requests pr
       JOIN users u ON u.id = pr.user_id
       JOIN user_profiles up ON up.user_id = pr.user_id
       JOIN payment_providers pp ON pp.id = pr.payment_provider_id
       ${where}
       ORDER BY CASE WHEN pr.status IN ('risk_review','pending') THEN 0 ELSE 1 END, pr.created_at ASC
       LIMIT 100`,
      params
    );

    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      userEmail: r.user_email,
      fullName: r.full_name,
      providerCode: r.provider_code,
      providerNameAr: r.provider_name_ar,
      countryCode: r.country_code.trim(),
      currencyCode: r.currency_code.trim(),
      requestedAmountMinor: Number(r.requested_amount_minor),
      feeAmountMinor: Number(r.fee_amount_minor),
      netPayoutMinor: Number(r.net_payout_minor),
      destinationMasked: r.destination_masked,
      status: r.status,
      riskScore: Number(r.risk_score),
      externalPayoutRef: r.external_payout_ref,
      reviewNote: r.review_note,
      createdAt: r.created_at.toISOString(),
      processedAt: r.processed_at?.toISOString() || null,
    }));
  }

  /**
   * Settles a withdrawal request: DEBIT SYS:PAYOUT_CLEARING -> CREDIT SYS:CASH_GATEWAY
   */
  async settlePayoutAdmin(payoutId: string, dto: SettlePayoutDto, req: AuthenticatedAdminRequest) {
    const result = await this.db.withTransaction(async (client) => {
      const pRes = await client.query<{
        id: string;
        user_id: string;
        net_payout_minor: string;
        status: string;
      }>(`SELECT id, user_id, net_payout_minor, status FROM payout_requests WHERE id = $1 FOR UPDATE`, [payoutId]);
      const p = pRes.rows[0];
      if (!p) throw new NotFoundException({ code: 'PAYOUT_NOT_FOUND', message: 'Payout request not found' });
      if (!['pending', 'risk_review', 'approved', 'processing'].includes(p.status)) {
        throw new ConflictException({ code: 'PAYOUT_ALREADY_FINALIZED', message: `Payout is already ${p.status}` });
      }

      const netMinor = Number(p.net_payout_minor);
      const tx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `payout_settle:${p.id}`,
        scope: 'ledger:payout_settle',
        userId: p.user_id,
        txType: 'payout_settled',
        status: 'posted',
        referenceType: 'payout_request',
        referenceId: p.id,
        description: `Settled withdrawal payout (Ref: ${dto.externalPayoutRef.trim()})`,
        metadata: { externalPayoutRef: dto.externalPayoutRef.trim(), adminId: req.authAdmin.adminId },
        lines: [
          { accountCode: 'SYS:PAYOUT_CLEARING:USD', direction: 'debit', amountMinor: netMinor },
          { accountCode: 'SYS:CASH_GATEWAY:USD', direction: 'credit', amountMinor: netMinor },
        ],
      });

      await client.query(
        `UPDATE payout_requests
         SET status = 'paid',
             ledger_final_tx_id = $2,
             external_payout_ref = $3,
             reviewed_by_admin_id = $4,
             review_note = $5,
             processed_at = now()
         WHERE id = $1`,
        [p.id, tx.transactionId, dto.externalPayoutRef.trim(), req.authAdmin.adminId, dto.reviewNote?.trim() || null]
      );

      return {
        payoutId: p.id,
        userId: p.user_id,
        status: 'paid',
        netPayoutMinor: netMinor,
        externalPayoutRef: dto.externalPayoutRef.trim(),
        ledgerFinalTxId: tx.transactionId,
      };
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'payout.settled',
      resourceType: 'payout_requests',
      resourceId: payoutId,
      afterState: result,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    await this.notifications
      .sendToUser({
        userId: result.userId,
        category: 'payout',
        title: 'تم تحويل مبلغ السحب بنجاح',
        body: `تم تنفيذ طلب السحب الخاص بك بنجاح. المرجع البنكي/المالي: ${result.externalPayoutRef}`,
      })
      .catch(() => {});

    return result;
  }

  /**
   * Rejects a withdrawal request and atomically restores the FULL requested amount (net + fee) back to Available.
   */
  async rejectPayoutAdmin(payoutId: string, dto: RejectPayoutDto, req: AuthenticatedAdminRequest) {
    const result = await this.db.withTransaction(async (client) => {
      const pRes = await client.query<{
        id: string;
        user_id: string;
        requested_amount_minor: string;
        fee_amount_minor: string;
        net_payout_minor: string;
        status: string;
      }>(
        `SELECT id, user_id, requested_amount_minor, fee_amount_minor, net_payout_minor, status
         FROM payout_requests WHERE id = $1 FOR UPDATE`,
        [payoutId]
      );
      const p = pRes.rows[0];
      if (!p) throw new NotFoundException({ code: 'PAYOUT_NOT_FOUND', message: 'Payout request not found' });
      if (!['pending', 'risk_review', 'approved', 'processing'].includes(p.status)) {
        throw new ConflictException({ code: 'PAYOUT_ALREADY_FINALIZED', message: `Cannot reject payout in state ${p.status}` });
      }

      const reqMinor = Number(p.requested_amount_minor);
      const feeMinor = Number(p.fee_amount_minor);
      const netMinor = Number(p.net_payout_minor);

      await this.ledger.ensureUserWalletAndAccounts(client, p.user_id);
      const lines: Array<{ accountCode: string; direction: 'debit' | 'credit'; amountMinor: number }> = [
        { accountCode: 'SYS:PAYOUT_CLEARING:USD', direction: 'debit', amountMinor: netMinor },
        { accountCode: this.ledger.userAccountCode(p.user_id, 'AVAILABLE'), direction: 'credit', amountMinor: reqMinor },
      ];
      if (feeMinor > 0) {
        lines.push({ accountCode: 'SYS:WITHDRAWAL_FEES:USD', direction: 'debit', amountMinor: feeMinor });
      }

      const refundTx = await this.ledger.postBalancedTransaction(client, {
        idempotencyKey: `payout_reject:${p.id}`,
        scope: 'ledger:payout_reject',
        userId: p.user_id,
        txType: 'payout_refunded',
        status: 'reversed',
        referenceType: 'payout_request',
        referenceId: p.id,
        description: `Rejected withdrawal refunded to Available (${dto.reviewNote.trim()})`,
        metadata: { adminId: req.authAdmin.adminId, reviewNote: dto.reviewNote.trim() },
        lines,
      });

      await client.query(
        `UPDATE payout_requests
         SET status = 'rejected',
             ledger_final_tx_id = $2,
             reviewed_by_admin_id = $3,
             review_note = $4,
             processed_at = now()
         WHERE id = $1`,
        [p.id, refundTx.transactionId, req.authAdmin.adminId, dto.reviewNote.trim()]
      );

      return {
        payoutId: p.id,
        userId: p.user_id,
        status: 'rejected',
        refundedAmountMinor: reqMinor,
        ledgerFinalTxId: refundTx.transactionId,
      };
    });

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'payout.rejected_and_refunded',
      resourceType: 'payout_requests',
      resourceId: payoutId,
      afterState: { ...result, reviewNote: dto.reviewNote },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    await this.notifications
      .sendToUser({
        userId: result.userId,
        category: 'payout',
        title: 'تم رفض طلب السحب وإعادة الرصيد لمحفظتك',
        body: `تمت إعادة ${(result.refundedAmountMinor / 100).toFixed(2)} USD إلى رصيدك المتاح. السبب: ${dto.reviewNote}`,
      })
      .catch(() => {});

    return result;
  }
}

@Controller('payouts')
@UseGuards(UserAuthGuard)
export class UserPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('providers')
  listProviders(@Req() req: AuthenticatedUserRequest) {
    return this.payouts.listAvailableProvidersForUser(req.authUser.userId);
  }

  @Post('request')
  request(
    @Req() req: AuthenticatedUserRequest,
    @Body() dto: RequestWithdrawalDto,
    @Headers('idempotency-key') idempotencyKey: string
  ) {
    return this.payouts.requestWithdrawal(req.authUser.userId, dto, idempotencyKey || '');
  }

  @Get()
  listMine(@Req() req: AuthenticatedUserRequest) {
    return this.payouts.listUserPayouts(req.authUser.userId);
  }

  @Get('statement')
  getStatement(@Req() req: AuthenticatedUserRequest) {
    return this.payouts.getUserAccountStatement(req.authUser.userId);
  }
}

@Controller('admin')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminPayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('payments/providers')
  @RequirePermissions(ADMIN_PERMISSIONS.PAYMENTS_READ)
  listProviders() {
    return this.payouts.listProvidersAdmin();
  }

  @Post('payments/providers')
  @RequirePermissions(ADMIN_PERMISSIONS.PAYMENTS_WRITE)
  createProvider(@Body() dto: CreatePaymentProviderDto, @Req() req: AuthenticatedAdminRequest) {
    return this.payouts.createProvider(dto, req);
  }

  @Patch('payments/providers/:id')
  @RequirePermissions(ADMIN_PERMISSIONS.PAYMENTS_WRITE)
  updateProvider(
    @Param('id') id: string,
    @Body() dto: UpdatePaymentProviderDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.payouts.updateProvider(id, dto, req);
  }

  @Post('payments/providers/:id/test')
  @RequirePermissions(ADMIN_PERMISSIONS.PAYMENTS_WRITE)
  testProvider(@Param('id') id: string) {
    return this.payouts.testProviderConnection(id);
  }

  @Get('payouts')
  @RequirePermissions(ADMIN_PERMISSIONS.PAYOUTS_READ)
  listPayouts(@Query('status') status?: string, @Query('country') country?: string) {
    return this.payouts.listPayoutsAdmin(status, country);
  }

  @Post('payouts/:id/settle')
  @RequirePermissions(ADMIN_PERMISSIONS.PAYOUTS_APPROVE)
  settle(@Param('id') id: string, @Body() dto: SettlePayoutDto, @Req() req: AuthenticatedAdminRequest) {
    return this.payouts.settlePayoutAdmin(id, dto, req);
  }

  @Post('payouts/:id/reject')
  @RequirePermissions(ADMIN_PERMISSIONS.PAYOUTS_APPROVE)
  reject(@Param('id') id: string, @Body() dto: RejectPayoutDto, @Req() req: AuthenticatedAdminRequest) {
    return this.payouts.rejectPayoutAdmin(id, dto, req);
  }
}

@Module({
  imports: [GeoModule, LedgerModule, AdminModule],
  controllers: [UserPayoutsController, AdminPayoutsController],
  providers: [PayoutsService],
  exports: [PayoutsService],
})
export class PayoutsModule {}
