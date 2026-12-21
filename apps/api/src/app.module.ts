import {
  Controller,
  Get,
  MiddlewareConsumer,
  Module,
  NestModule,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CryptoModule } from './common/crypto/crypto.module';
import { DatabaseModule, DatabaseService } from './common/db/database.module';
import { IdempotencyModule } from './common/idempotency/idempotency.module';
import { RateLimitMiddleware } from './common/middleware/rate-limit.middleware';
import { RedisModule, RedisService } from './common/redis/redis.module';
import { StorageModule } from './common/storage/storage.module';
import { AdminModule } from './modules/admin/admin.module';
import { AffiliateModule } from './modules/affiliate/affiliate.module';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CpaModule } from './modules/cpa/cpa.module';
import { FraudModule } from './modules/fraud/fraud.module';
import { GeoModule } from './modules/geo/geo.module';
import { LedgerModule } from './modules/ledger/ledger.module';
import { MarketingModule } from './modules/marketing/marketing.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PlatformOpsModule } from './modules/ops/ops.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { SuppliersModule } from './modules/suppliers/suppliers.module';
import { UsersModule } from './modules/users/users.module';

@Controller('health')
class HealthController {
  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService
  ) {}

  @Get()
  async check() {
    const [pgOk, redisOk] = await Promise.all([
      this.db.ping().catch(() => false),
      this.redis.ping().catch(() => false),
    ]);
    return {
      status: pgOk && redisOk ? 'ok' : 'degraded',
      service: 'qashflow-v2-api',
      version: '2.0.0',
      phase: 7,
      postgres: pgOk ? 'connected' : 'error',
      redis: redisOk ? 'connected' : 'error',
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Deep production readiness probe: verifies PostgreSQL, Redis, AND live Double-Entry Ledger
   * Trial Balance invariant (SUM(debit) - SUM(credit) === 0).
   */
  @Get('ready')
  async readiness() {
    const [pgOk, redisOk, ledgerRes] = await Promise.all([
      this.db.ping().catch(() => false),
      this.redis.ping().catch(() => false),
      this.db
        .query<{ total_debits: string; total_credits: string; entries_count: string }>(
          `SELECT
             COALESCE(SUM(CASE WHEN direction = 'debit' THEN amount_minor ELSE 0 END), 0)::text AS total_debits,
             COALESCE(SUM(CASE WHEN direction = 'credit' THEN amount_minor ELSE 0 END), 0)::text AS total_credits,
             COUNT(*)::text AS entries_count
           FROM ledger_entries`
        )
        .catch(() => null),
    ]);

    const debits = BigInt(ledgerRes?.rows[0]?.total_debits || '0');
    const credits = BigInt(ledgerRes?.rows[0]?.total_credits || '0');
    const trialBalanceDelta = debits - credits;
    const ledgerBalanced = ledgerRes !== null && trialBalanceDelta === 0n;

    if (!pgOk || !redisOk || !ledgerBalanced) {
      throw new ServiceUnavailableException({
        code: 'SERVICE_NOT_READY',
        message: 'One or more critical subsystems failed readiness check',
        details: {
          postgres: pgOk,
          redis: redisOk,
          ledgerBalanced,
          trialBalanceDelta: trialBalanceDelta.toString(),
        },
      });
    }

    return {
      status: 'ready',
      service: 'qashflow-v2-api',
      version: '2.0.0',
      phase: 7,
      checks: {
        postgres: 'ok',
        redis: 'ok',
        ledgerTrialBalance: {
          balanced: true,
          deltaMinor: 0,
          entriesCount: Number(ledgerRes.rows[0]?.entries_count || 0),
        },
      },
      timestamp: new Date().toISOString(),
    };
  }
}

@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    CryptoModule,
    IdempotencyModule,
    StorageModule,
    GeoModule,
    LedgerModule,
    AdminModule,
    FraudModule,
    NotificationsModule,
    AuthModule,
    UsersModule,
    SuppliersModule,
    CatalogModule,
    AffiliateModule,
    OrdersModule,
    CpaModule,
    MarketingModule,
    ReferralsModule,
    PayoutsModule,
    PlatformOpsModule,
  ],
  controllers: [HealthController],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RateLimitMiddleware).forRoutes('*');
  }
}
