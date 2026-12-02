import { type AppDatabase, createDb, type DbConnection } from '@gestion-comercial/db';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';

export const DATABASE_URL_TOKEN = Symbol('DATABASE_URL_TOKEN');

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly connection: DbConnection;

  constructor(@Inject(DATABASE_URL_TOKEN) connectionString: string) {
    this.connection = createDb(connectionString);
  }

  get db(): AppDatabase {
    return this.connection.db;
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection.pool.end();
  }
}
