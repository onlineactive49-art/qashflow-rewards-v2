import {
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
  Req,
  UseGuards,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { ADMIN_PERMISSIONS } from '@qashflow/shared';
import { CryptoService } from '../../common/crypto/crypto.module';
import { DatabaseService } from '../../common/db/database.module';
import { AdminModule, AuditLogService } from '../admin/admin.module';
import {
  AdminAuthGuard,
  PermissionsGuard,
  RequirePermissions,
  UserAuthGuard,
  type AuthenticatedAdminRequest,
  type AuthenticatedUserRequest,
} from '../auth/auth.guards';
import { NotificationsService } from '../notifications/notifications.module';

class CreateSupportTicketDto {
  @IsIn(['payout', 'order', 'affiliate', 'cpa', 'account', 'other'])
  category!: 'payout' | 'order' | 'affiliate' | 'cpa' | 'account' | 'other';

  @IsString()
  @Length(3, 160)
  subject!: string;

  @IsString()
  @Length(5, 3000)
  message!: string;
}

class ReplySupportTicketDto {
  @IsIn(['in_progress', 'resolved', 'closed'])
  status!: 'in_progress' | 'resolved' | 'closed';

  @IsString()
  @Length(2, 3000)
  adminReply!: string;
}

class UpsertTranslationDto {
  @IsString()
  @Length(2, 120)
  key!: string;

  @IsString()
  valueAr!: string;

  @IsString()
  valueEn!: string;

  @IsString()
  valueFr!: string;
}

class UpdateEmailSettingsDto {
  @IsString()
  @Length(2, 120)
  smtpHost!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort!: number;

  @IsBoolean()
  smtpSecure!: boolean;

  @IsString()
  @Length(2, 120)
  smtpUser!: string;

  @IsOptional()
  @IsString()
  smtpPassword?: string;

  @IsEmail()
  fromEmail!: string;

  @IsString()
  @Length(2, 80)
  fromName!: string;

  @IsBoolean()
  isEnabled!: boolean;
}

@Injectable()
export class PlatformOpsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly cryptoService: CryptoService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditLogService
  ) {}

  async createTicket(userId: string, dto: CreateSupportTicketDto) {
    const ticketNumber = `SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const res = await this.db.query<{ id: string; created_at: Date }>(
      `INSERT INTO support_tickets (ticket_number, user_id, category, subject, message)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, created_at`,
      [ticketNumber, userId, dto.category, dto.subject.trim(), dto.message.trim()]
    );
    return {
      id: res.rows[0].id,
      ticketNumber,
      category: dto.category,
      subject: dto.subject.trim(),
      status: 'open',
      createdAt: res.rows[0].created_at.toISOString(),
    };
  }

  async listUserTickets(userId: string) {
    const res = await this.db.query<{
      id: string;
      ticket_number: string;
      category: string;
      subject: string;
      message: string;
      status: string;
      admin_reply: string | null;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT * FROM support_tickets WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      ticketNumber: r.ticket_number,
      category: r.category,
      subject: r.subject,
      message: r.message,
      status: r.status,
      adminReply: r.admin_reply,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    }));
  }

  async listAdminTickets() {
    const res = await this.db.query<{
      id: string;
      ticket_number: string;
      user_id: string;
      user_email: string;
      full_name: string;
      category: string;
      subject: string;
      message: string;
      status: string;
      admin_reply: string | null;
      created_at: Date;
    }>(
      `SELECT t.*, u.email AS user_email, p.full_name
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       JOIN user_profiles p ON p.user_id = t.user_id
       ORDER BY CASE WHEN t.status = 'open' THEN 0 ELSE 1 END, t.created_at DESC
       LIMIT 100`
    );
    return res.rows.map((r) => ({
      id: r.id,
      ticketNumber: r.ticket_number,
      userId: r.user_id,
      userEmail: r.user_email,
      fullName: r.full_name,
      category: r.category,
      subject: r.subject,
      message: r.message,
      status: r.status,
      adminReply: r.admin_reply,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async replyTicketAdmin(ticketId: string, dto: ReplySupportTicketDto, req: AuthenticatedAdminRequest) {
    const res = await this.db.query<{ id: string; user_id: string; ticket_number: string }>(
      `UPDATE support_tickets
       SET status = $2, admin_reply = $3, replied_by_admin_id = $4, updated_at = now()
       WHERE id = $1
       RETURNING id, user_id, ticket_number`,
      [ticketId, dto.status, dto.adminReply.trim(), req.authAdmin.adminId]
    );
    const row = res.rows[0];
    if (!row) throw new NotFoundException({ code: 'TICKET_NOT_FOUND', message: 'Support ticket not found' });

    await this.notifications
      .sendToUser({
        userId: row.user_id,
        category: 'support',
        title: `رد الدعم الفني على التذكرة ${row.ticket_number}`,
        body: dto.adminReply.trim().slice(0, 240),
      })
      .catch(() => {});

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'support_ticket.replied',
      resourceType: 'support_tickets',
      resourceId: ticketId,
      afterState: { status: dto.status },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { id: row.id, ticketNumber: row.ticket_number, status: dto.status };
  }

  async listTranslations() {
    const res = await this.db.query<{
      key: string;
      value_ar: string;
      value_en: string;
      value_fr: string;
      updated_at: Date;
    }>(`SELECT key, value_ar, value_en, value_fr, updated_at FROM translation_overrides ORDER BY key ASC`);
    return res.rows.map((r) => ({
      key: r.key,
      valueAr: r.value_ar,
      valueEn: r.value_en,
      valueFr: r.value_fr,
      updatedAt: r.updated_at.toISOString(),
    }));
  }

  async upsertTranslation(dto: UpsertTranslationDto, req: AuthenticatedAdminRequest) {
    const cleanKey = dto.key.trim();
    await this.db.query(
      `INSERT INTO translation_overrides (key, value_ar, value_en, value_fr, updated_by_admin_id, updated_at)
       VALUES ($1,$2,$3,$4,$5,now())
       ON CONFLICT (key) DO UPDATE SET
         value_ar = EXCLUDED.value_ar,
         value_en = EXCLUDED.value_en,
         value_fr = EXCLUDED.value_fr,
         updated_by_admin_id = EXCLUDED.updated_by_admin_id,
         updated_at = now()`,
      [cleanKey, dto.valueAr, dto.valueEn, dto.valueFr, req.authAdmin.adminId]
    );
    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'translation.upserted',
      resourceType: 'translation_overrides',
      resourceId: cleanKey,
      afterState: { key: cleanKey },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { key: cleanKey, saved: true };
  }

  async getEmailSettingsAdmin() {
    const [setRes, secRes] = await Promise.all([
      this.db.query<{ value: Record<string, unknown> }>(`SELECT value FROM system_settings WHERE key = 'email_smtp'`),
      this.db.query<{ id: string }>(
        `SELECT id FROM api_integrations WHERE category = 'email_smtp' AND adapter_key = 'smtp_primary' LIMIT 1`
      ),
    ]);
    const val = setRes.rows[0]?.value || {};
    return {
      smtpHost: String(val.smtpHost || ''),
      smtpPort: Number(val.smtpPort || 587),
      smtpSecure: Boolean(val.smtpSecure),
      smtpUser: String(val.smtpUser || ''),
      fromEmail: String(val.fromEmail || 'noreply@qashflow.app'),
      fromName: String(val.fromName || 'QashFlow Rewards'),
      isEnabled: Boolean(val.isEnabled),
      hasEncryptedPassword: (secRes.rowCount || 0) > 0,
    };
  }

  async updateEmailSettingsAdmin(dto: UpdateEmailSettingsDto, req: AuthenticatedAdminRequest) {
    const pubSettings = {
      smtpHost: dto.smtpHost.trim(),
      smtpPort: dto.smtpPort,
      smtpSecure: dto.smtpSecure,
      smtpUser: dto.smtpUser.trim(),
      fromEmail: dto.fromEmail.trim(),
      fromName: dto.fromName.trim(),
      isEnabled: dto.isEnabled,
    };
    await this.db.query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at)
       VALUES ('email_smtp', $1::jsonb, $2, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(pubSettings), req.authAdmin.adminId]
    );

    if (dto.smtpPassword && dto.smtpPassword.trim()) {
      const enc = this.cryptoService.encryptSecret(dto.smtpPassword.trim());
      const existing = await this.db.query<{ id: string }>(
        `SELECT id FROM api_integrations WHERE category = 'email_smtp' AND adapter_key = 'smtp_primary' LIMIT 1`
      );
      if (existing.rowCount && existing.rowCount > 0) {
        await this.db.query(
          `UPDATE api_integrations SET secrets_encrypted = $2, is_enabled = $3, updated_at = now() WHERE id = $1`,
          [existing.rows[0].id, enc, dto.isEnabled]
        );
      } else {
        await this.db.query(
          `INSERT INTO api_integrations (category, name, adapter_key, secrets_encrypted, health_status, is_enabled)
           VALUES ('email_smtp', 'Primary Transactional SMTP', 'smtp_primary', $1, 'configured', $2)`,
          [enc, dto.isEnabled]
        );
      }
    }

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'email_settings.updated',
      resourceType: 'system_settings',
      resourceId: 'email_smtp',
      afterState: pubSettings,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return this.getEmailSettingsAdmin();
  }
}

@Controller('support')
@UseGuards(UserAuthGuard)
export class UserSupportController {
  constructor(private readonly ops: PlatformOpsService) {}

  @Get('tickets')
  listMine(@Req() req: AuthenticatedUserRequest) {
    return this.ops.listUserTickets(req.authUser.userId);
  }

  @Post('tickets')
  create(@Req() req: AuthenticatedUserRequest, @Body() dto: CreateSupportTicketDto) {
    return this.ops.createTicket(req.authUser.userId, dto);
  }
}

@Controller('i18n')
export class PublicI18nController {
  constructor(private readonly ops: PlatformOpsService) {}

  @Get('overrides')
  listOverrides() {
    return this.ops.listTranslations();
  }
}

@Controller('admin')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminOpsController {
  constructor(private readonly ops: PlatformOpsService) {}

  @Get('support/tickets')
  @RequirePermissions(ADMIN_PERMISSIONS.OVERVIEW_READ)
  listTickets() {
    return this.ops.listAdminTickets();
  }

  @Patch('support/tickets/:id')
  @RequirePermissions(ADMIN_PERMISSIONS.USERS_WRITE)
  replyTicket(
    @Param('id') id: string,
    @Body() dto: ReplySupportTicketDto,
    @Req() req: AuthenticatedAdminRequest
  ) {
    return this.ops.replyTicketAdmin(id, dto, req);
  }

  @Get('translations')
  @RequirePermissions(ADMIN_PERMISSIONS.SETTINGS_READ)
  listTranslations() {
    return this.ops.listTranslations();
  }

  @Put('translations')
  @RequirePermissions(ADMIN_PERMISSIONS.TRANSLATIONS_WRITE)
  upsertTranslation(@Body() dto: UpsertTranslationDto, @Req() req: AuthenticatedAdminRequest) {
    return this.ops.upsertTranslation(dto, req);
  }

  @Get('email-settings')
  @RequirePermissions(ADMIN_PERMISSIONS.SETTINGS_READ)
  getEmailSettings() {
    return this.ops.getEmailSettingsAdmin();
  }

  @Put('email-settings')
  @RequirePermissions(ADMIN_PERMISSIONS.SETTINGS_WRITE)
  updateEmailSettings(@Body() dto: UpdateEmailSettingsDto, @Req() req: AuthenticatedAdminRequest) {
    return this.ops.updateEmailSettingsAdmin(dto, req);
  }
}

@Module({
  imports: [AdminModule],
  controllers: [UserSupportController, PublicI18nController, AdminOpsController],
  providers: [PlatformOpsService],
  exports: [PlatformOpsService],
})
export class PlatformOpsModule {}
