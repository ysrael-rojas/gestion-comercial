import { readFileSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDb } from '@gestion-comercial/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const { Client } = pg;

const TEMPLATE_DB_NAME = 'gestion_comercial_template';
export const SHARED_PG_CONFIG_FILE = join(tmpdir(), 'gestion-comercial-shared-pg.json');

export interface SharedPgConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  templateDb: string;
}

export default async function globalSetup() {
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:18')
    .withDatabase(TEMPLATE_DB_NAME)
    .withUsername('postgres')
    .withPassword('postgres_test_password')
    .start();

  const templateAdminUrl = container.getConnectionUri();
  const host = container.getHost();
  const port = container.getMappedPort(5432);

  const initSqlPath = resolve(import.meta.dirname, '../../../../infra/scripts/init-db.sql');
  const initSql = readFileSync(initSqlPath, 'utf8');
  const migrationsFolder = resolve(import.meta.dirname, '../../../../packages/db/drizzle');

  const { pool, db } = createDb(templateAdminUrl);
  try {
    await pool.query(initSql);
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }

  // Marcar la plantilla como solo lectura / sin conexiones desde la BD de mantenimiento
  const maintenanceUrl = `postgresql://postgres:postgres_test_password@${host}:${port}/postgres`;
  const maintClient = new Client({ connectionString: maintenanceUrl });
  await maintClient.connect();
  try {
    await maintClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEMPLATE_DB_NAME}' AND pid <> pg_backend_pid()`,
    );
    await maintClient.query(
      `ALTER DATABASE "${TEMPLATE_DB_NAME}" WITH is_template true allow_connections false`,
    );
  } finally {
    await maintClient.end();
  }

  const config: SharedPgConfig = {
    host,
    port,
    user: 'postgres',
    password: 'postgres_test_password',
    templateDb: TEMPLATE_DB_NAME,
  };
  await writeFile(SHARED_PG_CONFIG_FILE, JSON.stringify(config), 'utf8');
  process.env.SHARED_PG_CONFIG_FILE = SHARED_PG_CONFIG_FILE;

  return async () => {
    await unlink(SHARED_PG_CONFIG_FILE).catch(() => undefined);
    await container.stop();
  };
}
