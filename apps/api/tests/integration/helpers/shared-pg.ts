import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDb } from '@gestion-comercial/db';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { SharedPgConfig } from '../global-setup.js';

const { Client } = pg;
const DEFAULT_SHARED_PG_CONFIG_FILE = join(tmpdir(), 'gestion-comercial-shared-pg.json');

export interface IsolatedTestDb {
  adminUrl: string;
  appUserUrl: string;
  cleanup: () => Promise<void>;
}

function sanitizePrefix(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24) || 'test'
  );
}

function loadSharedPgConfig(): SharedPgConfig | null {
  const filePath = process.env.SHARED_PG_CONFIG_FILE ?? DEFAULT_SHARED_PG_CONFIG_FILE;
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as SharedPgConfig;
  } catch {
    return null;
  }
}

/**
 * Crea una base PostgreSQL 18 aislada clonando la plantilla migrada del
 * contenedor compartido (iniciado por `global-setup.ts`). Si se ejecuta un
 * archivo fuera del `globalSetup`, levanta un contenedor efímero propio.
 */
export async function createIsolatedTestDb(prefix: string): Promise<IsolatedTestDb> {
  const shared = loadSharedPgConfig();
  if (shared) {
    const dbName = `gc_${sanitizePrefix(prefix)}_${randomBytes(4).toString('hex')}`;
    const maintenanceUrl = `postgresql://${shared.user}:${shared.password}@${shared.host}:${shared.port}/postgres`;

    const client = new Client({ connectionString: maintenanceUrl });
    await client.connect();
    try {
      await client.query(`CREATE DATABASE "${dbName}" TEMPLATE "${shared.templateDb}"`);
    } finally {
      await client.end();
    }

    const adminUrl = `postgresql://${shared.user}:${shared.password}@${shared.host}:${shared.port}/${dbName}`;
    const appUserUrl = `postgresql://app_user:app_dev_password@${shared.host}:${shared.port}/${dbName}`;

    return {
      adminUrl,
      appUserUrl,
      cleanup: async () => {
        const dropClient = new Client({ connectionString: maintenanceUrl });
        await dropClient.connect();
        try {
          await dropClient.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
        } finally {
          await dropClient.end();
        }
      },
    };
  }

  // Fallback aislado cuando se ejecuta sin globalSetup
  const container = await new PostgreSqlContainer('postgres:18')
    .withDatabase('gestion_comercial')
    .withUsername('postgres')
    .withPassword('postgres_test_password')
    .start();

  const adminUrl = container.getConnectionUri();
  const appUserUrl = `postgresql://app_user:app_dev_password@${container.getHost()}:${container.getMappedPort(5432)}/gestion_comercial`;

  const initSqlPath = resolve(import.meta.dirname, '../../../../../infra/scripts/init-db.sql');
  const initSql = readFileSync(initSqlPath, 'utf8');
  const migrationsFolder = resolve(import.meta.dirname, '../../../../../packages/db/drizzle');

  const { pool, db } = createDb(adminUrl);
  try {
    await pool.query(initSql);
    await migrate(db, { migrationsFolder });
  } finally {
    await pool.end();
  }

  return {
    adminUrl,
    appUserUrl,
    cleanup: async () => {
      await container.stop();
    },
  };
}
