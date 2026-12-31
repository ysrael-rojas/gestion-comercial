import { Global, Module } from '@nestjs/common';
import { DATABASE_URL_TOKEN, DatabaseService } from './database.service.js';

export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      'DATABASE_URL es obligatorio. Configúralo en tu archivo .env o variables de entorno.',
    );
  }
  return url;
}

@Global()
@Module({
  providers: [
    {
      provide: DATABASE_URL_TOKEN,
      useFactory: () => resolveDatabaseUrl(process.env),
    },
    DatabaseService,
  ],
  exports: [DatabaseService, DATABASE_URL_TOKEN],
})
export class DatabaseModule {}
