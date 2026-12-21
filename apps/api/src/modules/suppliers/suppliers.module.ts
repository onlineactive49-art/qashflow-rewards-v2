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
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Min,
} from 'class-validator';
import { ADMIN_PERMISSIONS } from '@qashflow/shared';
import { CryptoService } from '../../common/crypto/crypto.module';
import { DatabaseService } from '../../common/db/database.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  type AuthenticatedAdminRequest,
} from '../auth/auth.guards';
import { AdminModule, AuditLogService } from '../admin/admin.module';

/**
 * Plugin/Adapter interface for external supplier & digital-service API integrations.
 * New providers register an adapter key without rewriting core commerce services.
 */
export interface ISupplierAdapter {
  readonly adapterKey: string;
  testConnection(config: {
    baseUrl: string;
    authType: string;
    credentials: Record<string, string>;
  }): Promise<{ ok: boolean; latencyMs: number; message: string }>;
}

class GenericRestSupplierAdapter implements ISupplierAdapter {
  readonly adapterKey = 'generic_rest_v1';

  async testConnection(config: {
    baseUrl: string;
    authType: string;
    credentials: Record<string, string>;
  }): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    const start = Date.now();
    // SSRF guard: disallow private/loopback/metadata destinations
    let parsed: URL;
    try {
      parsed = new URL(config.baseUrl);
    } catch {
      return { ok: false, latencyMs: 0, message: 'Invalid baseUrl' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, latencyMs: 0, message: 'External supplier API must use HTTPS' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host === '169.254.169.254' ||
      host.endsWith('.internal')
    ) {
      return { ok: false, latencyMs: 0, message: 'Blocked private or metadata host' };
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (config.authType === 'bearer' && config.credentials.token) {
      headers.Authorization = `Bearer ${config.credentials.token}`;
    } else if (config.authType === 'api_key' && config.credentials.apiKey) {
      headers['X-API-Key'] = config.credentials.apiKey;
    }

    try {
      const resp = await fetch(config.baseUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(8000),
      });
      return {
        ok: resp.ok,
        latencyMs: Date.now() - start,
        message: resp.ok ? `Connected (HTTP ${resp.status})` : `Provider returned HTTP ${resp.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : 'Connection failed',
      };
    }
  }
}

class CreateSupplierDto {
  @IsString()
  @Length(2, 48)
  code!: string;

  @IsString()
  @Length(2, 120)
  name!: string;

  @IsIn(['admin_internal', 'external_api'])
  supplierType!: 'admin_internal' | 'external_api';

  @IsIn(['physical', 'digital', 'service', 'mixed'])
  domainScope!: 'physical' | 'digital' | 'service' | 'mixed';

  @IsArray()
  @IsString({ each: true })
  supportedCountries!: string[];

  @IsOptional()
  @IsEmail()
  contactEmail?: string;

  @IsOptional()
  @IsString()
  contactPhone?: string;

  @IsOptional()
  @IsIn(['pending', 'approved', 'suspended'])
  approvalStatus?: 'pending' | 'approved' | 'suspended';
}

class UpsertIntegrationDto {
  @IsString()
  @Length(2, 64)
  adapterKey!: string;

  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: false })
  baseUrl!: string;

  @IsIn(['api_key', 'bearer', 'hmac', 'oauth2'])
  authType!: 'api_key' | 'bearer' | 'hmac' | 'oauth2';

  @IsObject()
  credentials!: Record<string, string>;

  @IsOptional()
  @IsString()
  webhookSecret?: string;

  @IsOptional()
  @IsInt()
  @Min(5)
  syncIntervalMinutes?: number;

  @IsOptional()
  @IsBoolean()
  isEnabled?: boolean;
}

@Injectable()
export class SuppliersService {
  private readonly adapters = new Map<string, ISupplierAdapter>();

  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditLogService
  ) {
    const rest = new GenericRestSupplierAdapter();
    this.adapters.set(rest.adapterKey, rest);
  }

  listSupportedAdapters(): string[] {
    return Array.from(this.adapters.keys());
  }

  async listSuppliers() {
    const [supRes, intRes] = await Promise.all([
      this.db.query<{
        id: string;
        code: string;
        name: string;
        supplier_type: string;
        domain_scope: string;
        supported_countries: string[];
        contact_email: string | null;
        contact_phone: string | null;
        settlement_currency: string;
        approval_status: string;
        delivery_success_rate: string;
        created_at: Date;
      }>(`SELECT * FROM suppliers ORDER BY created_at DESC`),
      this.db.query<{
        id: string;
        supplier_id: string;
        adapter_key: string;
        base_url: string;
        auth_type: string;
        sync_interval_minutes: number;
        last_health_status: string;
        last_synced_at: Date | null;
        is_enabled: boolean;
      }>(
        `SELECT id, supplier_id, adapter_key, base_url, auth_type, sync_interval_minutes,
                last_health_status, last_synced_at, is_enabled
         FROM supplier_integrations`
      ),
    ]);

    const intBySupplier = new Map<string, Array<Record<string, unknown>>>();
    for (const row of intRes.rows) {
      const list = intBySupplier.get(row.supplier_id) || [];
      list.push({
        id: row.id,
        adapterKey: row.adapter_key,
        baseUrl: row.base_url,
        authType: row.auth_type,
        syncIntervalMinutes: row.sync_interval_minutes,
        lastHealthStatus: row.last_health_status,
        lastSyncedAt: row.last_synced_at?.toISOString() || null,
        isEnabled: row.is_enabled,
      });
      intBySupplier.set(row.supplier_id, list);
    }

    return supRes.rows.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      supplierType: s.supplier_type,
      domainScope: s.domain_scope,
      supportedCountries: s.supported_countries,
      contactEmail: s.contact_email,
      contactPhone: s.contact_phone,
      settlementCurrency: s.settlement_currency.trim(),
      approvalStatus: s.approval_status,
      deliverySuccessRate: Number(s.delivery_success_rate),
      integrations: intBySupplier.get(s.id) || [],
      createdAt: s.created_at.toISOString(),
    }));
  }

  async createSupplier(dto: CreateSupplierDto, req: AuthenticatedAdminRequest) {
    const cleanCode = dto.code.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const countries = dto.supportedCountries.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
    if (countries.length === 0) {
      throw new BadRequestException({ code: 'INVALID_COUNTRIES', message: 'Provide at least one ISO-2 country code' });
    }

    const exists = await this.db.query('SELECT 1 FROM suppliers WHERE code = $1', [cleanCode]);
    if (exists.rowCount && exists.rowCount > 0) {
      throw new ConflictException({ code: 'SUPPLIER_CODE_EXISTS', message: 'Supplier code already exists' });
    }

    const approval =
      dto.approvalStatus || (dto.supplierType === 'admin_internal' ? 'approved' : 'pending');

    const res = await this.db.query<{ id: string }>(
      `INSERT INTO suppliers
         (code, name, supplier_type, domain_scope, supported_countries, contact_email, contact_phone, approval_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id`,
      [
        cleanCode,
        dto.name.trim(),
        dto.supplierType,
        dto.domainScope,
        countries,
        dto.contactEmail || null,
        dto.contactPhone || null,
        approval,
      ]
    );
    const id = res.rows[0].id;
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'supplier.created',
      resourceType: 'suppliers',
      resourceId: id,
      afterState: { code: cleanCode, name: dto.name, supplierType: dto.supplierType, approval },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id, code: cleanCode, approvalStatus: approval };
  }

  async updateApprovalStatus(
    supplierId: string,
    approvalStatus: 'pending' | 'approved' | 'suspended',
    req: AuthenticatedAdminRequest
  ) {
    const before = await this.db.query<{ approval_status: string }>(
      'SELECT approval_status FROM suppliers WHERE id = $1',
      [supplierId]
    );
    if (!before.rowCount) {
      throw new NotFoundException({ code: 'SUPPLIER_NOT_FOUND', message: 'Supplier not found' });
    }
    await this.db.query('UPDATE suppliers SET approval_status = $2, updated_at = now() WHERE id = $1', [
      supplierId,
      approvalStatus,
    ]);
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'supplier.approval_updated',
      resourceType: 'suppliers',
      resourceId: supplierId,
      beforeState: before.rows[0],
      afterState: { approval_status: approvalStatus },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: supplierId, approvalStatus };
  }

  async upsertIntegration(
    supplierId: string,
    dto: UpsertIntegrationDto,
    req: AuthenticatedAdminRequest
  ) {
    if (!this.adapters.has(dto.adapterKey)) {
      throw new BadRequestException({
        code: 'UNKNOWN_ADAPTER',
        message: `Unsupported adapterKey. Supported: ${this.listSupportedAdapters().join(', ')}`,
      });
    }
    const sup = await this.db.query('SELECT id FROM suppliers WHERE id = $1', [supplierId]);
    if (!sup.rowCount) {
      throw new NotFoundException({ code: 'SUPPLIER_NOT_FOUND', message: 'Supplier not found' });
    }

    const credsEnc = this.crypto.encryptSecret(JSON.stringify(dto.credentials || {}));
    const hookEnc = dto.webhookSecret ? this.crypto.encryptSecret(dto.webhookSecret) : null;

    const res = await this.db.query<{ id: string }>(
      `INSERT INTO supplier_integrations
         (supplier_id, adapter_key, base_url, auth_type, credentials_encrypted, webhook_secret_encrypted, sync_interval_minutes, last_health_status, is_enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'untested',$8)
       ON CONFLICT (supplier_id, adapter_key) DO UPDATE SET
         base_url = EXCLUDED.base_url,
         auth_type = EXCLUDED.auth_type,
         credentials_encrypted = EXCLUDED.credentials_encrypted,
         webhook_secret_encrypted = COALESCE(EXCLUDED.webhook_secret_encrypted, supplier_integrations.webhook_secret_encrypted),
         sync_interval_minutes = EXCLUDED.sync_interval_minutes,
         last_health_status = 'untested',
         is_enabled = EXCLUDED.is_enabled
       RETURNING id`,
      [
        supplierId,
        dto.adapterKey,
        dto.baseUrl,
        dto.authType,
        credsEnc,
        hookEnc,
        dto.syncIntervalMinutes ?? 60,
        dto.isEnabled ?? false,
      ]
    );

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'supplier.integration_saved',
      resourceType: 'supplier_integrations',
      resourceId: res.rows[0].id,
      afterState: { supplierId, adapterKey: dto.adapterKey, baseUrl: dto.baseUrl, authType: dto.authType },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });

    return { id: res.rows[0].id, adapterKey: dto.adapterKey, lastHealthStatus: 'untested' };
  }

  async testIntegrationConnection(integrationId: string) {
    const res = await this.db.query<{
      id: string;
      adapter_key: string;
      base_url: string;
      auth_type: string;
      credentials_encrypted: string;
    }>(
      `SELECT id, adapter_key, base_url, auth_type, credentials_encrypted
       FROM supplier_integrations WHERE id = $1`,
      [integrationId]
    );
    const row = res.rows[0];
    if (!row) {
      throw new NotFoundException({ code: 'INTEGRATION_NOT_FOUND', message: 'Integration not found' });
    }
    const adapter = this.adapters.get(row.adapter_key);
    if (!adapter) {
      throw new BadRequestException({ code: 'UNKNOWN_ADAPTER', message: 'Adapter not registered' });
    }
    const credentials = JSON.parse(this.crypto.decryptSecret(row.credentials_encrypted)) as Record<
      string,
      string
    >;
    const outcome = await adapter.testConnection({
      baseUrl: row.base_url,
      authType: row.auth_type,
      credentials,
    });
    const status = outcome.ok ? 'healthy' : 'failed';
    await this.db.query(
      `UPDATE supplier_integrations SET last_health_status = $2, last_synced_at = now() WHERE id = $1`,
      [row.id, status]
    );
    return { integrationId: row.id, healthStatus: status, ...outcome };
  }
}

@Controller('admin/suppliers')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminSuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  @RequirePermissions(ADMIN_PERMISSIONS.SUPPLIERS_READ)
  list() {
    return this.suppliers.listSuppliers();
  }

  @Get('adapters')
  @RequirePermissions(ADMIN_PERMISSIONS.SUPPLIERS_READ)
  adapters() {
    return { adapters: this.suppliers.listSupportedAdapters() };
  }

  @Post()
  @RequirePermissions(ADMIN_PERMISSIONS.SUPPLIERS_WRITE)
  create(@Body() dto: CreateSupplierDto, @Req() req: AuthenticatedAdminRequest) {
    return this.suppliers.createSupplier(dto, req);
  }

  @Patch(':id/approval')
  @RequirePermissions(ADMIN_PERMISSIONS.SUPPLIERS_WRITE)
  approve(
    @Param('id') id: string,
    @Body() body: { approvalStatus: 'pending' | 'approved' | 'suspended' },
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.suppliers.updateApprovalStatus(id, body.approvalStatus, req);
  }

  @Post(':id/integrations')
  @RequirePermissions(ADMIN_PERMISSIONS.INTEGRATIONS_WRITE)
  saveIntegration(
    @Param('id') id: string,
    @Body() dto: UpsertIntegrationDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.suppliers.upsertIntegration(id, dto, req);
  }

  @Post('integrations/:integrationId/test')
  @RequirePermissions(ADMIN_PERMISSIONS.INTEGRATIONS_WRITE)
  testConnection(@Param('integrationId') integrationId: string) {
    return this.suppliers.testIntegrationConnection(integrationId);
  }
}

@Module({
  imports: [AdminModule],
  controllers: [AdminSuppliersController],
  providers: [SuppliersService],
  exports: [SuppliersService],
})
export class SuppliersModule {}
