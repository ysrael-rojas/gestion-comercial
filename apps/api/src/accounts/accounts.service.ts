import type {
  AccountListResponse,
  AccountWithBalance,
  CreateAccountBody,
  UpdateAccountBody,
} from '@gestion-comercial/contract';
import { accounts, type OrganizationTx, withOrganization } from '@gestion-comercial/db';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ConfigAuditLogService } from '../config/config.audit-log.service.js';
import { isPgUniqueViolation } from '../config/config.mappers.js';
import { DatabaseService } from '../db/database.service.js';

interface DerivedAccountDbRow {
  [key: string]: unknown;
  id: string;
  organization_id: string;
  kind: 'cash_box' | 'bank' | 'wallet' | 'card';
  name: string;
  bank_name: string | null;
  account_number: string | null;
  cci: string | null;
  currency: string;
  opening_balance: string;
  balance: string;
  is_active: boolean;
  created_at: Date | string;
}

@Injectable()
export class AccountsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService,
  ) {}

  async list(tenant: TenantContext): Promise<AccountListResponse> {
    const asOf = new Date().toISOString();
    const cashBoxFilter = tenant.role === 'cashier' ? sql`AND a.kind = 'cash_box'` : sql``;

    const items = await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const result = await tx.execute<DerivedAccountDbRow>(sql`
        SELECT
          a.id,
          a.organization_id,
          a.kind,
          a.name,
          a.bank_name,
          a.account_number,
          a.cci,
          TRIM(a.currency) AS currency,
          a.opening_balance::numeric(16,2)::text AS opening_balance,
          (
            a.opening_balance
              + COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'in'), 0)
              - COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'out'), 0)
          )::numeric(16,2)::text AS balance,
          a.is_active,
          a.created_at
        FROM accounts a
        LEFT JOIN ledger_entries l
          ON l.account_id = a.id
         AND l.organization_id = a.organization_id
        WHERE a.organization_id = ${tenant.organizationId}::uuid
          ${cashBoxFilter}
        GROUP BY a.id
        ORDER BY a.is_active DESC, a.kind ASC, a.name ASC
      `);
      return result.rows.map(mapDerivedAccountRow);
    });

    return { items, asOf };
  }

  async create(tenant: TenantContext, body: CreateAccountBody): Promise<AccountWithBalance> {
    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const openingBalance = normalizeDecimalString(body.openingBalance ?? '0.00');
        const [created] = await tx
          .insert(accounts)
          .values({
            organizationId: tenant.organizationId,
            kind: body.kind,
            name: body.name.trim(),
            bankName: normalizeNullable(body.bankName),
            accountNumber: normalizeNullable(body.accountNumber),
            cci: body.cci ?? null,
            currency: body.currency,
            openingBalance,
            isActive: true,
            createdBy: tenant.userId,
          })
          .returning();

        if (!created) {
          throw new Error('Failed to create account');
        }

        await this.auditLog.record(tx, {
          organizationId: tenant.organizationId,
          entityType: 'account',
          entityId: created.id,
          action: 'create',
          changes: {
            before: null,
            after: {
              kind: created.kind,
              name: created.name,
              bankName: created.bankName,
              cci: created.cci,
              currency: created.currency.trim(),
              openingBalance: created.openingBalance,
            },
          },
          reason: `Alta de cuenta ${created.name}`,
          changedBy: tenant.userId,
        });

        return this.getByIdInTx(tx, tenant.organizationId, created.id);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una cuenta llamada "${body.name.trim()}".`);
      }
      throw error;
    }
  }

  async update(
    tenant: TenantContext,
    id: string,
    body: UpdateAccountBody,
  ): Promise<AccountWithBalance> {
    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const [existing] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, id), eq(accounts.organizationId, tenant.organizationId)))
          .limit(1);

        if (!existing) {
          throw new NotFoundException('No encontramos la cuenta indicada.');
        }

        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        const patch: Partial<typeof accounts.$inferInsert> = {};

        if (body.name !== undefined && body.name.trim() !== existing.name) {
          before.name = existing.name;
          after.name = body.name.trim();
          patch.name = body.name.trim();
        }
        if (body.bankName !== undefined) {
          const nextBank = normalizeNullable(body.bankName);
          if (nextBank !== existing.bankName) {
            before.bankName = existing.bankName;
            after.bankName = nextBank;
            patch.bankName = nextBank;
          }
        }
        if (body.accountNumber !== undefined) {
          const nextAccNum = normalizeNullable(body.accountNumber);
          if (nextAccNum !== existing.accountNumber) {
            before.accountNumber = existing.accountNumber;
            after.accountNumber = nextAccNum;
            patch.accountNumber = nextAccNum;
          }
        }
        if (body.cci !== undefined && body.cci !== existing.cci) {
          before.cci = existing.cci;
          after.cci = body.cci;
          patch.cci = body.cci;
        }
        if (body.isActive !== undefined && body.isActive !== existing.isActive) {
          before.isActive = existing.isActive;
          after.isActive = body.isActive;
          patch.isActive = body.isActive;
        }

        if (Object.keys(after).length > 0) {
          await tx
            .update(accounts)
            .set(patch)
            .where(
              and(eq(accounts.id, existing.id), eq(accounts.organizationId, tenant.organizationId)),
            );

          await this.auditLog.record(tx, {
            organizationId: tenant.organizationId,
            entityType: 'account',
            entityId: existing.id,
            action: 'update',
            changes: { before, after },
            reason: `Actualización de cuenta ${existing.name}`,
            changedBy: tenant.userId,
          });
        }

        return this.getByIdInTx(tx, tenant.organizationId, existing.id);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Ya existe otra cuenta con ese nombre en tu empresa.');
      }
      throw error;
    }
  }

  private async getByIdInTx(
    tx: OrganizationTx,
    organizationId: string,
    accountId: string,
  ): Promise<AccountWithBalance> {
    const result = await tx.execute<DerivedAccountDbRow>(sql`
      SELECT
        a.id,
        a.organization_id,
        a.kind,
        a.name,
        a.bank_name,
        a.account_number,
        a.cci,
        TRIM(a.currency) AS currency,
        a.opening_balance::numeric(16,2)::text AS opening_balance,
        (
          a.opening_balance
            + COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'in'), 0)
            - COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'out'), 0)
        )::numeric(16,2)::text AS balance,
        a.is_active,
        a.created_at
      FROM accounts a
      LEFT JOIN ledger_entries l
        ON l.account_id = a.id
       AND l.organization_id = a.organization_id
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.id = ${accountId}::uuid
      GROUP BY a.id
      LIMIT 1
    `);

    const row = result.rows[0];
    if (!row) {
      throw new NotFoundException('No encontramos la cuenta.');
    }
    return mapDerivedAccountRow(row);
  }
}

function mapDerivedAccountRow(row: DerivedAccountDbRow): AccountWithBalance {
  const createdAt =
    row.created_at instanceof Date
      ? row.created_at.toISOString()
      : new Date(row.created_at).toISOString();

  return {
    id: row.id,
    organizationId: row.organization_id,
    kind: row.kind,
    name: row.name,
    bankName: row.bank_name,
    accountNumber: row.account_number,
    cci: row.cci,
    currency: row.currency === 'USD' ? 'USD' : 'PEN',
    openingBalance: row.opening_balance,
    balance: row.balance,
    isActive: row.is_active,
    createdAt,
  };
}

function normalizeNullable(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeDecimalString(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.includes('.')) {
    return `${trimmed}.00`;
  }
  const [whole, frac = ''] = trimmed.split('.');
  return `${whole}.${frac.padEnd(2, '0').slice(0, 2)}`;
}
