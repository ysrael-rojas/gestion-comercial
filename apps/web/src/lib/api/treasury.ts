import {
  type CloseCashSessionData,
  type CloseCashSessionResponse,
  type CreateAccountData,
  type CreateLedgerEntryData,
  closeCashSession,
  createAccount,
  createLedgerEntry,
  type GetCurrentCashSessionResponse,
  type GetDashboardTodayResponse,
  getCurrentCashSession,
  getDashboardToday,
  type ListAccountsResponse,
  type ListCashSessionsResponse,
  type ListDashboardMovementsData,
  type ListDashboardMovementsResponse,
  type ListLedgerEntriesResponse,
  listAccounts,
  listCashSessions,
  listDashboardMovements,
  listLedgerEntries,
  type OpenCashSessionData,
  type OpenCashSessionResponse,
  openCashSession,
  type UpdateAccountData,
  updateAccount,
} from '@gestion-comercial/api-client';
import { client, unwrap } from './client';

export type AccountWithBalance = ListAccountsResponse['items'][number];
export type LedgerEntry = ListLedgerEntriesResponse['items'][number];
export type CurrentCashSession = GetCurrentCashSessionResponse;
export type CashSession = OpenCashSessionResponse;
export type CashSessionBreakdown = NonNullable<GetCurrentCashSessionResponse['breakdown']>;
export type CashBoxSummary = GetCurrentCashSessionResponse['cashBoxes'][number];
export type CloseCashSessionResult = CloseCashSessionResponse;
export type ListCashSessionsResult = ListCashSessionsResponse;
export type DashboardToday = GetDashboardTodayResponse;
export type DashboardMovementItem = ListDashboardMovementsResponse['items'][number];
export type DashboardMovementList = ListDashboardMovementsResponse;

export async function fetchAccounts(): Promise<ListAccountsResponse> {
  return unwrap(await listAccounts({ client }));
}

export async function createAccountItem(body: CreateAccountData['body']) {
  return unwrap(await createAccount({ client, body }));
}

export async function updateAccountItem(id: string, body: UpdateAccountData['body']) {
  return unwrap(await updateAccount({ client, path: { id }, body }));
}

export async function fetchLedgerEntries(params?: {
  accountId?: string;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
  page?: number;
  sortBy?: 'occurredAt' | 'businessDate' | 'amount' | 'direction';
  sortDir?: 'asc' | 'desc';
}): Promise<ListLedgerEntriesResponse> {
  return unwrap(
    await listLedgerEntries({
      client,
      query: {
        accountId: params?.accountId || undefined,
        from: params?.from || undefined,
        to: params?.to || undefined,
        limit: params?.limit ?? 25,
        cursor: params?.cursor,
        page: params?.page,
        sortBy: params?.sortBy,
        sortDir: params?.sortDir,
      },
    }),
  );
}

export async function createLedgerEntryItem(
  idempotencyKey: string,
  body: CreateLedgerEntryData['body'],
): Promise<LedgerEntry> {
  return unwrap(
    await createLedgerEntry({
      client,
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body,
    }),
  );
}

export async function fetchCurrentCashSession(accountId?: string): Promise<CurrentCashSession> {
  return unwrap(
    await getCurrentCashSession({
      client,
      query: accountId ? { accountId } : undefined,
    }),
  );
}

export async function fetchCashSessions(params?: {
  accountId?: string;
  status?: 'open' | 'closed';
  limit?: number;
  cursor?: string;
  page?: number;
  sortBy?: 'openedAt' | 'closedAt' | 'difference' | 'status';
  sortDir?: 'asc' | 'desc';
}): Promise<ListCashSessionsResult> {
  return unwrap(
    await listCashSessions({
      client,
      query: {
        accountId: params?.accountId,
        status: params?.status,
        limit: params?.limit ?? 20,
        cursor: params?.cursor,
        page: params?.page,
        sortBy: params?.sortBy,
        sortDir: params?.sortDir,
      },
    }),
  );
}

export async function openCashSessionItem(
  idempotencyKey: string,
  body: OpenCashSessionData['body'],
): Promise<CashSession> {
  return unwrap(
    await openCashSession({
      client,
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body,
    }),
  );
}

export async function closeCashSessionItem(
  id: string,
  idempotencyKey: string,
  body: CloseCashSessionData['body'],
): Promise<CloseCashSessionResult> {
  return unwrap(
    await closeCashSession({
      client,
      path: { id },
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body,
    }),
  );
}

export async function fetchDashboardToday(): Promise<DashboardToday> {
  return unwrap(await getDashboardToday({ client }));
}

export async function fetchDashboardMovements(
  query?: ListDashboardMovementsData['query'],
): Promise<DashboardMovementList> {
  return unwrap(
    await listDashboardMovements({
      client,
      query,
    }),
  );
}
