import { Module } from '@nestjs/common';
import { AuthModule } from '@thallesp/nestjs-better-auth';
import { AuthContextModule } from './auth/auth-context.module.js';
import { createBetterAuth } from './auth/better-auth.config.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './db/database.module.js';
import { DatabaseService } from './db/database.service.js';
import { HealthController } from './health/health.controller.js';
import { MeController } from './me/me.controller.js';

@Module({
  imports: [
    DatabaseModule,
    AuthContextModule,
    ConfigModule,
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
})
export class AppModule {}
