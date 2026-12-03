import { Global, Module } from '@nestjs/common';
import { DATABASE_URL_TOKEN, DatabaseService } from './database.service.js';

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_URL_TOKEN,
      useFactory: () =>
        process.env.DATABASE_URL ??
        'postgresql://app_user:app_dev_password@localhost:55432/gestion_comercial',
    },
    DatabaseService,
  ],
  exports: [DatabaseService, DATABASE_URL_TOKEN],
})
export class DatabaseModule {}
