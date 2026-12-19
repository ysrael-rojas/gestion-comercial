import type {
  CreateLedgerEntryBody,
  LedgerEntry,
  ListLedgerEntriesQuery,
  ListLedgerEntriesResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
  ledgerEntries,
  type OrganizationTx,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import { Money } from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, lt, lte, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { isPgUniqueViolation } from '../config/config.mappers.js';
import { DatabaseService } from '../db/database.service.js';

@Injectable()
export class LedgerService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async list(
    tenant: TenantContext,
    query: ListLedgerEntriesQuery,
  ): Promise<ListLedgerEntriesResponse> {
    const asOf = new Date().toISOString();

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const baseConditions = [eq(ledgerEntries.organizationId, tenant.organizationId)];

      if (query.accountId) {
        baseConditions.push(eq(ledgerEntries.accountId, query.accountId));
      }
      if (query.from) {
        baseConditions.push(gte(ledgerEntries.businessDate, query.from));
      }
      if (query.to) {
        baseConditions.push(lte(ledgerEntries.businessDate, query.to));
      }
      if (tenant.role === 'cashier') {
        baseConditions.push(eq(accounts.kind, 'cash_box'));
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(ledgerEntries)
        .innerJoin(accounts, eq(ledgerEntries.accountId, accounts.id))
        .where(and(...baseConditions));
      const totalCount = countRow?.count ?? 0;

      const isPageMode = query.page !== undefined;
      const conditions = [...baseConditions];

      if (!isPageMode && query.cursor) {
        const [cursorTimeRaw, cursorId] = query.cursor.split('|');
        if (cursorTimeRaw && cursorId) {
          const cursorDate = new Date(cursorTimeRaw);
          if (!Number.isNaN(cursorDate.getTime())) {
            const cursorClause = or(
              lt(ledgerEntries.occurredAt, cursorDate),
              and(eq(ledgerEntries.occurredAt, cursorDate), lt(ledgerEntries.id, cursorId)),
            );
            if (cursorClause) {
              conditions.push(cursorClause);
            }
          }
        }
      }

      const dirFn = query.sortDir === 'asc' ? asc : desc;
      const orderByClauses = (() => {
        switch (query.sortBy) {
          case 'businessDate':
            return [
              dirFn(ledgerEntries.businessDate),
              desc(ledgerEntries.occurredAt),
              desc(ledgerEntries.id),
            ];
          case 'amount':
            return [
              dirFn(ledgerEntries.amount),
              desc(ledgerEntries.occurredAt),
              desc(ledgerEntries.id),
            ];
          case 'direction':
            return [
              dirFn(ledgerEntries.direction),
              desc(ledgerEntries.occurredAt),
              desc(ledgerEntries.id),
            ];
          case 'occurredAt':
          default:
            return [dirFn(ledgerEntries.occurredAt), dirFn(ledgerEntries.id)];
        }
      })();

      const baseQuery = tx
        .select({
          entry: ledgerEntries,
          accountName: accounts.name,
          accountKind: accounts.kind,
          createdByName: user.name,
        })
        .from(ledgerEntries)
        .innerJoin(accounts, eq(ledgerEntries.accountId, accounts.id))
        .leftJoin(user, eq(ledgerEntries.createdBy, user.id))
        .where(and(...conditions))
        .orderBy(...orderByClauses)
        .limit(query.limit + 1);

      const rows =
        query.page !== undefined
          ? await baseQuery.offset((query.page - 1) * query.limit)
          : await baseQuery;

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;

      const items = sliced.map((r) =>
        mapLedgerEntryRow(r.entry, r.accountName, r.accountKind, r.createdByName),
      );
      const last = sliced[sliced.length - 1]?.entry;
      const nextCursor = hasMore && last ? `${last.occurredAt.toISOString()}|${last.id}` : null;

      return { items, nextCursor, totalCount, asOf };
    });
  }

  async create(
    tenant: TenantContext,
    rawIdempotencyKey: string | undefined,
    body: CreateLedgerEntryBody,
  ): Promise<LedgerEntry> {
    const idempotencyKey = rawIdempotencyKey?.trim();
    if (!idempotencyKey) {
      throw new BadRequestException('El encabezado Idempotency-Key es obligatorio.');
    }

    const normalizedAmount = Money.fromString(body.amount).toFixed();

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const existing = await this.findByIdempotencyKey(tx, tenant.organizationId, idempotencyKey);
        if (existing) {
          assertIdempotentMatch(existing, body, normalizedAmount);
          return existing;
        }

        const [account] = await tx
          .select()
          .from(accounts)
          .where(
            and(
              eq(accounts.id, body.accountId),
              eq(accounts.organizationId, tenant.organizationId),
            ),
          )
          .limit(1);

        if (!account) {
          throw new NotFoundException('No encontramos la cuenta seleccionada.');
        }

        if (!account.isActive) {
          throw new ConflictException('Esta cuenta está inactiva y no acepta nuevos movimientos.');
        }

        if (tenant.role === 'cashier' && account.kind !== 'cash_box') {
          throw new ForbiddenException(
            'Tu perfil solo puede registrar movimientos en cajas físicas.',
          );
        }

        const occurredAt = body.occurredAt ? new Date(body.occurredAt) : new Date();
        if (Number.isNaN(occurredAt.getTime())) {
          throw new BadRequestException('La fecha y hora del movimiento son inválidas.');
        }

        const [inserted] = await tx
          .insert(ledgerEntries)
          .values({
            organizationId: tenant.organizationId,
            accountId: account.id,
            direction: body.direction,
            amount: normalizedAmount,
            currency: account.currency.trim(),
            occurredAt,
            businessDate: sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`,
            sourceType: 'manual',
            sourcePaymentId: null,
            sourceCashSessionId: null,
            sourceAdjustmentId: null,
            idempotencyKey,
            note: body.note?.trim() || null,
            createdBy: tenant.userId,
          })
          .returning();

        if (!inserted) {
          throw new Error('Failed to insert ledger_entries row');
        }

        const [author] = await tx
          .select({ name: user.name })
          .from(user)
          .where(eq(user.id, tenant.userId))
          .limit(1);

        return mapLedgerEntryRow(inserted, account.name, account.kind, author?.name ?? 'Usuario');
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
          const existing = await this.findByIdempotencyKey(
            tx,
            tenant.organizationId,
            idempotencyKey,
          );
          if (!existing) {
            throw error;
          }
          assertIdempotentMatch(existing, body, normalizedAmount);
          return existing;
        });
      }
      throw error;
    }
  }

  private async findByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<LedgerEntry | null> {
    const [row] = await tx
      .select({
        entry: ledgerEntries,
        accountName: accounts.name,
        accountKind: accounts.kind,
        createdByName: user.name,
      })
      .from(ledgerEntries)
      .innerJoin(accounts, eq(ledgerEntries.accountId, accounts.id))
      .leftJoin(user, eq(ledgerEntries.createdBy, user.id))
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          eq(ledgerEntries.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (!row) {
      return null;
    }

    return mapLedgerEntryRow(row.entry, row.accountName, row.accountKind, row.createdByName);
  }
}

function assertIdempotentMatch(
  existing: LedgerEntry,
  body: CreateLedgerEntryBody,
  normalizedAmount: string,
): void {
  const sameAccount = existing.accountId === body.accountId;
  const sameDirection = existing.direction === body.direction;
  const sameAmount = Money.fromString(existing.amount).equals(Money.fromString(normalizedAmount));

  if (!sameAccount || !sameDirection || !sameAmount) {
    throw new ConflictException(
      'Ya existe otro movimiento distinto registrado con la misma clave de idempotencia.',
    );
  }
}

export function mapLedgerEntryRow(
  entry: typeof ledgerEntries.$inferSelect,
  accountName: string,
  accountKind: 'cash_box' | 'bank' | 'wallet' | 'card',
  createdByName: string | null,
): LedgerEntry {
  return {
    id: entry.id,
    organizationId: entry.organizationId,
    accountId: entry.accountId,
    accountName,
    accountKind,
    direction: entry.direction,
    amount: Money.fromString(entry.amount).toFixed(),
    currency: entry.currency.trim() === 'USD' ? 'USD' : 'PEN',
    occurredAt: entry.occurredAt.toISOString(),
    businessDate: entry.businessDate,
    sourceType: entry.sourceType,
    note: entry.note ?? null,
    createdAt: entry.createdAt.toISOString(),
    createdBy: entry.createdBy,
    createdByName: createdByName ?? 'Usuario',
  };
}
