import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from '@thallesp/nestjs-better-auth';
import { AccountsModule } from './accounts/accounts.module.js';
import { AuthContextModule } from './auth/auth-context.module.js';
import { createBetterAuth } from './auth/better-auth.config.js';
import { CashSessionsModule } from './cash-sessions/cash-sessions.module.js';
import { ConfigModule } from './config/config.module.js';
import { CounterpartiesModule } from './counterparties/counterparties.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { DatabaseModule } from './db/database.module.js';
import { DatabaseService } from './db/database.service.js';
import { HealthController } from './health/health.controller.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { MeController } from './me/me.controller.js';
import { ObligationsModule } from './obligations/obligations.module.js';
import { PaymentReceiptsModule } from './payment-receipts/payment-receipts.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PurchasesModule } from './purchases/purchases.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { SalesModule } from './sales/sales.module.js';
import { SetupModule } from './setup/setup.module.js';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      useFactory: () => [
        {
          ttl: Number(process.env.RATE_LIMIT_TTL_MS ?? 60_000),
          limit: Number(process.env.RATE_LIMIT_MAX ?? 120),
          skipIf: () =>
            process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== 'true',
        },
      ],
    }),
    DatabaseModule,
    AuthContextModule,
    ConfigModule,
    AccountsModule,
    LedgerModule,
    CounterpartiesModule,
    DashboardModule,
    SalesModule,
    PurchasesModule,
    PaymentsModule,
    PaymentReceiptsModule,
    ObligationsModule,
    CashSessionsModule,
    ReportsModule,
    SetupModule,
    AuthModule.forRootAsync({
      inject: [DatabaseService],
      useFactory: (database: DatabaseService) => ({
        auth: createBetterAuth(database.db),
        bodyParser: {
          json: { limit: '2mb' },
          urlencoded: { limit: '2mb', extended: true },
        },
      }),
    }),
  ],
  controllers: [HealthController, MeController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
