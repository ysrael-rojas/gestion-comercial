import type {
  CashAdjustment,
  CashBoxSummary,
  CashSession,
  CashSessionBreakdown,
  CloseCashSessionBody,
  CloseCashSessionResponse,
  CurrentCashSessionResponse,
  LedgerEntry,
  ListCashSessionsQuery,
  ListCashSessionsResponse,
  OpenCashSessionBody,
} from '@gestion-comercial/contract';
import {
  accounts,
  cashAdjustments,
  cashSessions,
  ledgerEntries,
  type OrganizationTx,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import {
  calculateCashDifference,
  calculateDenominationTotal,
  type DenominationCounts,
  Money,
  normalizeDenominationCounts,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { decodeTypedCursor, encodeTypedCursor } from '../common/cursor.js';
import { requireIdempotencyKey } from '../common/idempotency.js';
import { isPgUniqueViolation } from '../common/pg-errors.js';
import { DatabaseService } from '../db/database.service.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';

interface CashBoxBalanceRow {
  [key: string]: unknown;
  id: string;
  name: string;
  currency: string;
  balance: string;
  is_active: boolean;
}

interface BreakdownSumRow {
  [key: string]: unknown;
  cash_sales_in: string;
  other_in: string;
  total_out: string;
}

@Injectable()
export class CashSessionsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async getCurrent(tenant: TenantContext, accountId?: string): Promise<CurrentCashSessionResponse> {
    const asOf = new Date().toISOString();

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const cashBoxes = await this.loadCashBoxes(tx, tenant.organizationId);

      const conditions = [
        eq(cashSessions.organizationId, tenant.organizationId),
        eq(cashSessions.status, 'open'),
      ];
      if (accountId) {
        conditions.push(eq(cashSessions.accountId, accountId));
      }

      const [openRow] = await tx
        .select()
        .from(cashSessions)
        .where(and(...conditions))
        .orderBy(desc(cashSessions.openedAt))
        .limit(1);

      if (!openRow) {
        return {
          session: null,
          breakdown: null,
          cashBoxes,
          canApproveAdjustment: tenant.ability.can('create', 'CashAdjustment'),
          asOf,
        };
      }

      const session = await this.hydrateSession(tx, openRow);
      const breakdown = await this.computeBreakdown(tx, {
        organizationId: tenant.organizationId,
        accountId: openRow.accountId,
        openedAt: openRow.openedAt,
        openingAmount: openRow.openingAmount,
        closedAt: openRow.closedAt,
        adjustmentId: session.adjustment?.id ?? null,
      });

      return {
        session,
        breakdown,
        cashBoxes,
        canApproveAdjustment: tenant.ability.can('create', 'CashAdjustment'),
        asOf,
      };
    });
  }

  async list(
    tenant: TenantContext,
    query: ListCashSessionsQuery,
  ): Promise<ListCashSessionsResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const baseConditions = [eq(cashSessions.organizationId, tenant.organizationId)];

      if (query.accountId) {
        baseConditions.push(eq(cashSessions.accountId, query.accountId));
      }
      if (query.status) {
        baseConditions.push(eq(cashSessions.status, query.status));
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(cashSessions)
        .where(and(...baseConditions));
      const totalCount = countRow?.count ?? 0;

      const pageNum = query.page;
      const isPageMode = pageNum !== undefined;
      const activeSortBy = query.sortBy ?? 'openedAt';
      const activeSortDir = query.sortDir === 'asc' ? 'asc' : 'desc';
      const conditions = [...baseConditions];

      if (!isPageMode && query.cursor) {
        const decoded = decodeTypedCursor(query.cursor, activeSortBy, activeSortDir, {
          sortBy: 'openedAt',
          sortDir: 'desc',
        });
        if (decoded && activeSortBy === 'openedAt') {
          const cursorDate = new Date(decoded.value);
          if (!Number.isNaN(cursorDate.getTime())) {
            const cmp = activeSortDir === 'asc' ? gt : lt;
            const cursorClause = or(
              cmp(cashSessions.openedAt, cursorDate),
              and(eq(cashSessions.openedAt, cursorDate), cmp(cashSessions.id, decoded.id)),
            );
            if (cursorClause) {
              conditions.push(cursorClause);
            }
          }
        } else if (decoded && activeSortBy === 'status') {
          const cmp = activeSortDir === 'asc' ? gt : lt;
          const cursorClause = or(
            cmp(cashSessions.status, decoded.value as 'open' | 'closed'),
            and(
              eq(cashSessions.status, decoded.value as 'open' | 'closed'),
              cmp(cashSessions.id, decoded.id),
            ),
          );
          if (cursorClause) {
            conditions.push(cursorClause);
          }
        }
      }

      const dirFn = activeSortDir === 'asc' ? asc : desc;
      const orderByClauses = (() => {
        switch (activeSortBy) {
          case 'closedAt':
            return [
              dirFn(cashSessions.closedAt),
              desc(cashSessions.openedAt),
              desc(cashSessions.id),
            ];
          case 'difference':
            return [
              dirFn(cashSessions.differenceAmount),
              desc(cashSessions.openedAt),
              desc(cashSessions.id),
            ];
          case 'status':
            return [dirFn(cashSessions.status), dirFn(cashSessions.id)];
          default:
            return [dirFn(cashSessions.openedAt), dirFn(cashSessions.id)];
        }
      })();

      const baseQuery = tx
        .select()
        .from(cashSessions)
        .where(and(...conditions))
        .orderBy(...orderByClauses)
        .limit(query.limit + 1);

      const rows =
        pageNum !== undefined
          ? await baseQuery.offset((pageNum - 1) * query.limit)
          : await baseQuery;

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;
      const items = await this.hydrateSessions(tx, sliced);
      const last = sliced[sliced.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeTypedCursor(
              activeSortBy,
              activeSortDir,
              activeSortBy === 'status'
                ? last.status
                : activeSortBy === 'closedAt'
                  ? (last.closedAt?.toISOString() ?? '')
                  : activeSortBy === 'difference'
                    ? (last.differenceAmount ?? '')
                    : last.openedAt.toISOString(),
              last.id,
            )
          : null;

      return { items, nextCursor, totalCount };
    });
  }

  async open(
    tenant: TenantContext,
    rawIdempotencyKey: string | undefined,
    body: OpenCashSessionBody,
  ): Promise<CashSession> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
    const normalizedOpening = Money.fromString(body.openingAmount ?? '0.00').toFixed();

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const existingByKey = await this.findByOpenIdempotencyKey(
          tx,
          tenant.organizationId,
          idempotencyKey,
        );
        if (existingByKey) {
          assertOpenIdempotentMatch(existingByKey, body.accountId, normalizedOpening);
          return this.hydrateSession(tx, existingByKey);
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
          throw new NotFoundException('No encontramos la caja seleccionada.');
        }

        if (!account.isActive) {
          throw new ConflictException('Esta caja está inactiva y no puede abrirse.');
        }

        if (account.kind !== 'cash_box') {
          throw new BadRequestException('Solo puedes abrir sesiones en cuentas de tipo Caja.');
        }

        const existingOpen = await this.findOpenForAccount(
          tx,
          tenant.organizationId,
          body.accountId,
        );
        if (existingOpen) {
          throw new ConflictException({
            error: 'Caja ya abierta',
            message: 'Ya hay una caja abierta. Puedes continuar contando desde la sesión actual.',
            openSessionId: existingOpen.id,
          });
        }

        const openedAt = new Date();
        const [inserted] = await tx
          .insert(cashSessions)
          .values({
            organizationId: tenant.organizationId,
            accountId: account.id,
            status: 'open',
            openedAt,
            openedBy: tenant.userId,
            openingAmount: normalizedOpening,
            openIdempotencyKey: idempotencyKey,
          })
          .returning();

        if (!inserted) {
          throw new Error('Failed to insert cash_sessions row');
        }

        if (Money.fromString(normalizedOpening).isPositive()) {
          await tx.insert(ledgerEntries).values({
            organizationId: tenant.organizationId,
            accountId: account.id,
            direction: 'in',
            amount: normalizedOpening,
            currency: account.currency.trim(),
            occurredAt: openedAt,
            businessDate: limaBusinessDateExpr(openedAt),
            sourceType: 'cash_session',
            sourcePaymentId: null,
            sourceCashSessionId: inserted.id,
            sourceAdjustmentId: null,
            idempotencyKey: `cash-session:${inserted.id}:open`,
            note: 'Apertura de caja',
            createdBy: tenant.userId,
          });
        }

        return this.hydrateSession(tx, inserted);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
          const existingByKey = await this.findByOpenIdempotencyKey(
            tx,
            tenant.organizationId,
            idempotencyKey,
          );
          if (existingByKey) {
            assertOpenIdempotentMatch(existingByKey, body.accountId, normalizedOpening);
            return this.hydrateSession(tx, existingByKey);
          }

          const existingOpen = await this.findOpenForAccount(
            tx,
            tenant.organizationId,
            body.accountId,
          );
          if (existingOpen) {
            throw new ConflictException({
              error: 'Caja ya abierta',
              message: 'Ya hay una caja abierta. Puedes continuar contando desde la sesión actual.',
              openSessionId: existingOpen.id,
            });
          }

          throw error;
        });
      }
      throw error;
    }
  }

  async close(
    tenant: TenantContext,
    sessionId: string,
    rawIdempotencyKey: string | undefined,
    body: CloseCashSessionBody,
  ): Promise<CloseCashSessionResponse> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);

    let normalizedCounts: DenominationCounts;
    try {
      normalizedCounts = normalizeDenominationCounts(body.denominationCounts);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'El conteo de billetes y monedas no es válido.',
      );
    }
    const countedTotals = calculateDenominationTotal(normalizedCounts);

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [sessionRow] = await tx
        .select()
        .from(cashSessions)
        .where(
          and(
            eq(cashSessions.id, sessionId),
            eq(cashSessions.organizationId, tenant.organizationId),
          ),
        )
        .for('update')
        .limit(1);

      if (!sessionRow) {
        throw new NotFoundException('No encontramos la sesión de caja.');
      }

      if (sessionRow.status === 'closed') {
        if (sessionRow.closeIdempotencyKey === idempotencyKey) {
          return this.hydrateCloseReplay(tx, sessionRow);
        }
        throw new ConflictException('Esta caja ya fue cerrada.');
      }

      const [account] = await tx
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.id, sessionRow.accountId),
            eq(accounts.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!account) {
        throw new NotFoundException('No encontramos la cuenta asociada a la caja.');
      }

      const breakdown = await this.computeBreakdown(tx, {
        organizationId: tenant.organizationId,
        accountId: sessionRow.accountId,
        openedAt: sessionRow.openedAt,
        openingAmount: sessionRow.openingAmount,
        closedAt: null,
        adjustmentId: null,
      });

      const expected = Money.fromString(breakdown.expectedAmount);
      const diff = calculateCashDifference(expected, countedTotals.total);
      const closedAt = new Date();
      const currency = account.currency.trim() === 'USD' ? 'USD' : 'PEN';

      let adjustmentLedgerEntry: LedgerEntry | null = null;

      if (body.registerAdjustment && !diff.difference.isZero()) {
        if (!tenant.ability.can('create', 'CashAdjustment')) {
          throw new ForbiddenException(
            'Solo un Administrador puede aprobar y registrar una diferencia de caja.',
          );
        }

        const reason = body.adjustmentReason?.trim() ?? '';
        if (reason.length < 3) {
          throw new BadRequestException('Indica el motivo del ajuste (mínimo 3 caracteres).');
        }

        const adjustmentDirection = diff.status === 'shortage' ? 'out' : 'in';
        const adjustmentAmount = diff.absoluteDifference.toFixed();

        const [insertedAdjustment] = await tx
          .insert(cashAdjustments)
          .values({
            organizationId: tenant.organizationId,
            cashSessionId: sessionRow.id,
            direction: adjustmentDirection,
            amount: adjustmentAmount,
            reason,
            approvedBy: tenant.userId,
            createdBy: tenant.userId,
          })
          .returning();

        if (!insertedAdjustment) {
          throw new Error('Failed to insert cash_adjustments row');
        }

        const notePrefix =
          diff.status === 'shortage'
            ? 'Ajuste por faltante de caja'
            : 'Ajuste por sobrante de caja';

        const [insertedAdjLedger] = await tx
          .insert(ledgerEntries)
          .values({
            organizationId: tenant.organizationId,
            accountId: account.id,
            direction: adjustmentDirection,
            amount: adjustmentAmount,
            currency,
            occurredAt: closedAt,
            businessDate: limaBusinessDateExpr(closedAt),
            sourceType: 'adjustment',
            sourcePaymentId: null,
            sourceCashSessionId: null,
            sourceAdjustmentId: insertedAdjustment.id,
            idempotencyKey: `cash-adjustment:${insertedAdjustment.id}`,
            note: `${notePrefix}: ${reason}`,
            createdBy: tenant.userId,
          })
          .returning();

        if (!insertedAdjLedger) {
          throw new Error('Failed to insert adjustment ledger_entries row');
        }

        const authorName = await this.lookupUserName(tx, tenant.userId);
        adjustmentLedgerEntry = mapLedgerEntryRow(
          insertedAdjLedger,
          account.name,
          account.kind,
          authorName,
        );
      }

      const [updatedSession] = await tx
        .update(cashSessions)
        .set({
          status: 'closed',
          closedAt,
          closedBy: tenant.userId,
          expectedAmount: expected.toFixed(),
          countedAmount: countedTotals.total.toFixed(),
          differenceAmount: diff.difference.toFixed(),
          denominationCounts: normalizedCounts,
          closingNote: body.closingNote?.trim() || null,
          closeIdempotencyKey: idempotencyKey,
          updatedAt: closedAt,
        })
        .where(
          and(
            eq(cashSessions.id, sessionRow.id),
            eq(cashSessions.organizationId, tenant.organizationId),
          ),
        )
        .returning();

      if (!updatedSession) {
        throw new Error('Failed to update cash_sessions row to closed');
      }

      let closingLedgerEntry: LedgerEntry | null = null;
      if (countedTotals.total.isPositive()) {
        const [insertedCloseLedger] = await tx
          .insert(ledgerEntries)
          .values({
            organizationId: tenant.organizationId,
            accountId: account.id,
            direction: 'out',
            amount: countedTotals.total.toFixed(),
            currency,
            occurredAt: closedAt,
            businessDate: limaBusinessDateExpr(closedAt),
            sourceType: 'cash_session',
            sourcePaymentId: null,
            sourceCashSessionId: sessionRow.id,
            sourceAdjustmentId: null,
            idempotencyKey: `cash-session:${sessionRow.id}:close`,
            note: 'Cierre de caja',
            createdBy: tenant.userId,
          })
          .returning();

        if (!insertedCloseLedger) {
          throw new Error('Failed to insert closing ledger_entries row');
        }

        const authorName = await this.lookupUserName(tx, tenant.userId);
        closingLedgerEntry = mapLedgerEntryRow(
          insertedCloseLedger,
          account.name,
          account.kind,
          authorName,
        );
      }

      const session = await this.hydrateSession(tx, updatedSession);
      return {
        session,
        breakdown,
        adjustmentLedgerEntry,
        closingLedgerEntry,
      };
    });
  }

  private async hydrateCloseReplay(
    tx: OrganizationTx,
    sessionRow: typeof cashSessions.$inferSelect,
  ): Promise<CloseCashSessionResponse> {
    const session = await this.hydrateSession(tx, sessionRow);
    const breakdown = await this.computeBreakdown(tx, {
      organizationId: sessionRow.organizationId,
      accountId: sessionRow.accountId,
      openedAt: sessionRow.openedAt,
      openingAmount: sessionRow.openingAmount,
      closedAt: sessionRow.closedAt,
      adjustmentId: session.adjustment?.id ?? null,
    });

    const [account] = await tx
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.id, sessionRow.accountId),
          eq(accounts.organizationId, sessionRow.organizationId),
        ),
      )
      .limit(1);

    let adjustmentLedgerEntry: LedgerEntry | null = null;
    if (session.adjustment && account) {
      const [adjLedger] = await tx
        .select()
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.organizationId, sessionRow.organizationId),
            eq(ledgerEntries.sourceAdjustmentId, session.adjustment.id),
          ),
        )
        .limit(1);
      if (adjLedger) {
        const authorName = await this.lookupUserName(tx, adjLedger.createdBy);
        adjustmentLedgerEntry = mapLedgerEntryRow(
          adjLedger,
          account.name,
          account.kind,
          authorName,
        );
      }
    }

    let closingLedgerEntry: LedgerEntry | null = null;
    if (account) {
      const [closeLedger] = await tx
        .select()
        .from(ledgerEntries)
        .where(
          and(
            eq(ledgerEntries.organizationId, sessionRow.organizationId),
            eq(ledgerEntries.idempotencyKey, `cash-session:${sessionRow.id}:close`),
          ),
        )
        .limit(1);
      if (closeLedger) {
        const authorName = await this.lookupUserName(tx, closeLedger.createdBy);
        closingLedgerEntry = mapLedgerEntryRow(closeLedger, account.name, account.kind, authorName);
      }
    }

    return {
      session,
      breakdown,
      adjustmentLedgerEntry,
      closingLedgerEntry,
    };
  }

  private async loadCashBoxes(
    tx: OrganizationTx,
    organizationId: string,
  ): Promise<CashBoxSummary[]> {
    const result = await tx.execute<CashBoxBalanceRow>(sql`
      SELECT
        a.id,
        a.name,
        TRIM(a.currency) AS currency,
        (
          a.opening_balance
            + COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'in'), 0)
            - COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'out'), 0)
        )::numeric(16,2)::text AS balance,
        a.is_active
      FROM accounts a
      LEFT JOIN ledger_entries l
        ON l.account_id = a.id
       AND l.organization_id = a.organization_id
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.kind = 'cash_box'
      GROUP BY a.id
      ORDER BY a.is_active DESC, a.name ASC
    `);

    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      currency: row.currency === 'USD' ? 'USD' : 'PEN',
      balance: Money.fromString(row.balance).toFixed(),
      isActive: row.is_active,
    }));
  }

  private async computeBreakdown(
    tx: OrganizationTx,
    params: {
      organizationId: string;
      accountId: string;
      openedAt: Date;
      openingAmount: string;
      closedAt: Date | null;
      adjustmentId: string | null;
    },
  ): Promise<CashSessionBreakdown> {
    const upperBoundClause = params.closedAt ? sql`AND l.occurred_at <= ${params.closedAt}` : sql``;
    const excludeAdjustmentClause = params.adjustmentId
      ? sql`AND (l.source_adjustment_id IS NULL OR l.source_adjustment_id <> ${params.adjustmentId}::uuid)`
      : sql``;

    const result = await tx.execute<BreakdownSumRow>(sql`
      SELECT
        COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'in' AND l.source_type = 'payment'), 0)::numeric(16,2)::text AS cash_sales_in,
        COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'in' AND l.source_type <> 'payment'), 0)::numeric(16,2)::text AS other_in,
        COALESCE(SUM(l.amount) FILTER (WHERE l.direction = 'out'), 0)::numeric(16,2)::text AS total_out
      FROM ledger_entries l
      WHERE l.organization_id = ${params.organizationId}::uuid
        AND l.account_id = ${params.accountId}::uuid
        AND l.occurred_at >= ${params.openedAt}
        AND l.source_type <> 'cash_session'
        ${upperBoundClause}
        ${excludeAdjustmentClause}
    `);

    const sums = result.rows[0];
    const opening = Money.fromString(params.openingAmount);
    const cashSales = Money.fromString(sums?.cash_sales_in ?? '0.00');
    const otherIn = Money.fromString(sums?.other_in ?? '0.00');
    const totalIn = cashSales.add(otherIn);
    const totalOut = Money.fromString(sums?.total_out ?? '0.00');
    const expected = opening.add(totalIn).sub(totalOut);

    return {
      openingAmount: opening.toFixed(),
      cashSalesIn: cashSales.toFixed(),
      otherIn: otherIn.toFixed(),
      totalIn: totalIn.toFixed(),
      totalOut: totalOut.toFixed(),
      expectedAmount: expected.toFixed(),
    };
  }

  private async findOpenForAccount(
    tx: OrganizationTx,
    organizationId: string,
    accountId: string,
  ): Promise<typeof cashSessions.$inferSelect | null> {
    const [row] = await tx
      .select()
      .from(cashSessions)
      .where(
        and(
          eq(cashSessions.organizationId, organizationId),
          eq(cashSessions.accountId, accountId),
          eq(cashSessions.status, 'open'),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  private async findByOpenIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    openIdempotencyKey: string,
  ): Promise<typeof cashSessions.$inferSelect | null> {
    const [row] = await tx
      .select()
      .from(cashSessions)
      .where(
        and(
          eq(cashSessions.organizationId, organizationId),
          eq(cashSessions.openIdempotencyKey, openIdempotencyKey),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  private async lookupUserName(tx: OrganizationTx, userId: string): Promise<string> {
    const [u] = await tx.select({ name: user.name }).from(user).where(eq(user.id, userId)).limit(1);
    return u?.name ?? 'Usuario';
  }

  private async hydrateSession(
    tx: OrganizationTx,
    row: typeof cashSessions.$inferSelect,
  ): Promise<CashSession> {
    const [hydrated] = await this.hydrateSessions(tx, [row]);
    if (!hydrated) {
      throw new Error('Failed to hydrate cash session');
    }
    return hydrated;
  }

  private async hydrateSessions(
    tx: OrganizationTx,
    rows: Array<typeof cashSessions.$inferSelect>,
  ): Promise<CashSession[]> {
    if (rows.length === 0) {
      return [];
    }

    const sessionIds = rows.map((r) => r.id);
    const accountIds = Array.from(new Set(rows.map((r) => r.accountId)));

    const [accountRows, adjustmentRows] = await Promise.all([
      tx
        .select({ id: accounts.id, name: accounts.name, currency: accounts.currency })
        .from(accounts)
        .where(inArray(accounts.id, accountIds)),
      tx.select().from(cashAdjustments).where(inArray(cashAdjustments.cashSessionId, sessionIds)),
    ]);

    const userIdSet = new Set<string>();
    for (const r of rows) {
      userIdSet.add(r.openedBy);
      if (r.closedBy) userIdSet.add(r.closedBy);
    }
    for (const a of adjustmentRows) {
      userIdSet.add(a.approvedBy);
      userIdSet.add(a.createdBy);
    }

    const userRows =
      userIdSet.size > 0
        ? await tx
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(inArray(user.id, Array.from(userIdSet)))
        : [];

    const accountMap = new Map(accountRows.map((a) => [a.id, a]));
    const userMap = new Map(userRows.map((u) => [u.id, u.name]));
    const adjustmentMap = new Map(adjustmentRows.map((a) => [a.cashSessionId, a]));

    return rows.map((row) => {
      const account = accountMap.get(row.accountId);
      const rawAdjustment = adjustmentMap.get(row.id);

      const adjustment: CashAdjustment | null = rawAdjustment
        ? {
            id: rawAdjustment.id,
            organizationId: rawAdjustment.organizationId,
            cashSessionId: rawAdjustment.cashSessionId,
            direction: rawAdjustment.direction,
            amount: Money.fromString(rawAdjustment.amount).toFixed(),
            reason: rawAdjustment.reason,
            approvedBy: rawAdjustment.approvedBy,
            approvedByName: userMap.get(rawAdjustment.approvedBy) ?? 'Usuario',
            createdAt: rawAdjustment.createdAt.toISOString(),
            createdBy: rawAdjustment.createdBy,
            createdByName: userMap.get(rawAdjustment.createdBy) ?? 'Usuario',
          }
        : null;

      return {
        id: row.id,
        organizationId: row.organizationId,
        accountId: row.accountId,
        accountName: account?.name ?? 'Caja',
        currency: account?.currency.trim() === 'USD' ? 'USD' : 'PEN',
        status: row.status,
        openedAt: row.openedAt.toISOString(),
        openedBy: row.openedBy,
        openedByName: userMap.get(row.openedBy) ?? 'Usuario',
        openingAmount: Money.fromString(row.openingAmount).toFixed(),
        closedAt: row.closedAt ? row.closedAt.toISOString() : null,
        closedBy: row.closedBy ?? null,
        closedByName: row.closedBy ? (userMap.get(row.closedBy) ?? 'Usuario') : null,
        expectedAmount:
          row.expectedAmount !== null ? Money.fromString(row.expectedAmount).toFixed() : null,
        countedAmount:
          row.countedAmount !== null ? Money.fromString(row.countedAmount).toFixed() : null,
        differenceAmount:
          row.differenceAmount !== null ? Money.fromString(row.differenceAmount).toFixed() : null,
        denominationCounts: row.denominationCounts ?? null,
        closingNote: row.closingNote ?? null,
        adjustment,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
      };
    });
  }
}

function assertOpenIdempotentMatch(
  existing: typeof cashSessions.$inferSelect,
  accountId: string,
  normalizedOpening: string,
): void {
  const sameAccount = existing.accountId === accountId;
  const sameAmount = Money.fromString(existing.openingAmount).equals(
    Money.fromString(normalizedOpening),
  );
  if (!sameAccount || !sameAmount) {
    throw new ConflictException(
      'Ya existe otra apertura de caja distinta con la misma clave de idempotencia.',
    );
  }
}

function limaBusinessDateExpr(occurredAt: Date) {
  return sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`;
}
