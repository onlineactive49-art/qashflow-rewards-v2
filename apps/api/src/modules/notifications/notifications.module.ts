import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Global,
  Injectable,
  Module,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { ADMIN_PERMISSIONS } from '@qashflow/shared';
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

class SendAdminNotificationDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  @Length(2, 2)
  countryCode?: string;

  @IsIn(['in_app', 'push', 'email'])
  channel!: 'in_app' | 'push' | 'email';

  @IsString()
  @Length(2, 32)
  category!: string;

  @IsString()
  @Length(2, 160)
  title!: string;

  @IsString()
  @Length(2, 2000)
  body!: string;

  @IsOptional()
  @IsString()
  actionUrl?: string;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditLogService
  ) {}

  async sendToUser(params: {
    userId: string;
    channel?: 'in_app' | 'push' | 'email';
    category: string;
    title: string;
    body: string;
    actionUrl?: string;
  }) {
    const res = await this.db.query<{ id: string; created_at: Date }>(
      `INSERT INTO notifications (user_id, channel, category, title, body, action_url)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, created_at`,
      [
        params.userId,
        params.channel || 'in_app',
        params.category,
        params.title.trim(),
        params.body.trim(),
        params.actionUrl?.trim() || null,
      ]
    );
    return { id: res.rows[0].id, createdAt: res.rows[0].created_at.toISOString() };
  }

  async listForUser(userId: string, unreadOnly = false) {
    const filter = unreadOnly ? 'AND read_at IS NULL' : '';
    const [rowsRes, countRes] = await Promise.all([
      this.db.query<{
        id: string;
        channel: string;
        category: string;
        title: string;
        body: string;
        action_url: string | null;
        read_at: Date | null;
        created_at: Date;
      }>(
        `SELECT id, channel, category, title, body, action_url, read_at, created_at
         FROM notifications
         WHERE user_id = $1 ${filter}
         ORDER BY created_at DESC
         LIMIT 50`,
        [userId]
      ),
      this.db.query<{ cnt: string }>(
        `SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = $1 AND read_at IS NULL`,
        [userId]
      ),
    ]);

    return {
      unreadCount: Number(countRes.rows[0]?.cnt || 0),
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        channel: r.channel,
        category: r.category,
        title: r.title,
        body: r.body,
        actionUrl: r.action_url,
        readAt: r.read_at?.toISOString() || null,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }

  async markRead(userId: string, notificationId: string) {
    await this.db.query(
      `UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2`,
      [notificationId, userId]
    );
    return { id: notificationId, read: true };
  }

  async markAllRead(userId: string) {
    const res = await this.db.query(
      `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
      [userId]
    );
    return { markedRead: res.rowCount || 0 };
  }

  async adminDispatch(dto: SendAdminNotificationDto, req: AuthenticatedAdminRequest) {
    let recipientsCount = 0;

    if (dto.userId) {
      await this.sendToUser({
        userId: dto.userId,
        channel: dto.channel,
        category: dto.category,
        title: dto.title,
        body: dto.body,
        actionUrl: dto.actionUrl,
      });
      recipientsCount = 1;
    } else {
      // Broadcast to active users (optionally filtered by countryCode)
      const params: unknown[] = [dto.channel, dto.category, dto.title.trim(), dto.body.trim(), dto.actionUrl?.trim() || null];
      let countryFilter = '';
      if (dto.countryCode) {
        const cc = dto.countryCode.trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(cc)) {
          throw new BadRequestException({ code: 'INVALID_COUNTRY_CODE', message: 'Invalid ISO-2 country code' });
        }
        params.push(cc);
        countryFilter = `AND p.country_code = $${params.length}`;
      }
      const res = await this.db.query(
        `INSERT INTO notifications (user_id, channel, category, title, body, action_url)
         SELECT u.id, $1, $2, $3, $4, $5
         FROM users u
         JOIN user_profiles p ON p.user_id = u.id
         WHERE u.status = 'active' ${countryFilter}`,
        params
      );
      recipientsCount = res.rowCount || 0;
    }

    await this.audit.record({
      actorType: 'admin',
      actorId: req.authAdmin.adminId,
      action: 'notifications.dispatched',
      resourceType: 'notifications',
      resourceId: dto.userId || dto.countryCode || 'broadcast_all',
      afterState: { channel: dto.channel, category: dto.category, title: dto.title, recipientsCount },
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return { dispatched: true, recipientsCount };
  }
}

@Controller('notifications')
@UseGuards(UserAuthGuard)
export class UserNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Req() req: AuthenticatedUserRequest, @Query('unreadOnly') unreadOnly?: string) {
    return this.notifications.listForUser(req.authUser.userId, unreadOnly === 'true');
  }

  @Patch(':id/read')
  markRead(@Req() req: AuthenticatedUserRequest, @Param('id') id: string) {
    return this.notifications.markRead(req.authUser.userId, id);
  }

  @Post('read-all')
  markAllRead(@Req() req: AuthenticatedUserRequest) {
    return this.notifications.markAllRead(req.authUser.userId);
  }
}

@Controller('admin/notifications')
@UseGuards(AdminAuthGuard, PermissionsGuard)
export class AdminNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post('send')
  @RequirePermissions(ADMIN_PERMISSIONS.NOTIFICATIONS_WRITE)
  send(@Body() dto: SendAdminNotificationDto, @Req() req: AuthenticatedAdminRequest) {
    return this.notifications.adminDispatch(dto, req);
  }
}

@Global()
@Module({
  imports: [AdminModule],
  controllers: [UserNotificationsController, AdminNotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
