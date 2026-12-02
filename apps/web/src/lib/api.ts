import {
  type CheckSaleNumberData,
  type CheckSaleNumberResponse,
  type CloseVoucherSeriesData,
  type CreateAccountData,
  type CreateCounterpartyData,
  type CreateLedgerEntryData,
  type CreateLegalThresholdData,
  type CreateSaleData,
  type CreateSaleResponse,
  type CreateTaxRateData,
  type CreateVoucherSeriesData,
  checkSaleNumber,
  client,
  closeVoucherSeries,
  createAccount,
  createCounterparty,
  createLedgerEntry,
  createLegalThreshold,
  createSale,
  createTaxRate,
  createVoucherSeries,
  type GetCounterpartyResponse,
  type GetMeErrors,
  type GetMeResponse,
  type GetOrganizationConfigResponse,
  type GetSaleFormContextResponse,
  type GetSaleResponse,
  getCounterparty,
  getHealth,
  getMe,
  getOrganizationConfig,
  getSale,
  getSaleFormContext,
  type ListAccountsResponse,
  type ListConfigAuditLogResponse,
  type ListCounterpartiesResponse,
  type ListLedgerEntriesResponse,
  type ListLegalThresholdsResponse,
  type ListSalesResponse,
  type ListVoucherSeriesResponse,
  listAccounts,
  listConfigAuditLog,
  listCounterparties,
  listLedgerEntries,
  listLegalThresholds,
  listSales,
  listTaxRates,
  listVoucherSeries,
  revertConfigAuditLog,
  type UpdateAccountData,
  type UpdateCounterpartyData,
  type UpdateOrganizationConfigData,
  type UpdateVoucherSeriesData,
  updateAccount,
  updateCounterparty,
  updateOrganizationConfig,
  updateVoucherSeries,
  type VoidGapSaleData,
  voidGapSale,
  voidSale,
} from '@gestion-comercial/api-client';

export type MeResponse = GetMeResponse;
export type OrganizationConfigResponse = GetOrganizationConfigResponse;
export type VoucherSeries = ListVoucherSeriesResponse['items'][number];
export type LegalThreshold = ListLegalThresholdsResponse['items'][number];
export type ConfigAuditLogItem = ListConfigAuditLogResponse['items'][number];
export type AccountWithBalance = ListAccountsResponse['items'][number];
export type LedgerEntry = ListLedgerEntriesResponse['items'][number];
export type Counterparty = GetCounterpartyResponse;
export type Sale = GetSaleResponse;
export type CreateSaleResult = CreateSaleResponse;
export type SaleNumberWarning = CreateSaleResponse['warnings'][number];
export type CheckSaleNumberResult = CheckSaleNumberResponse;
export type SaleFormContext = GetSaleFormContextResponse;
export type ProblemDetails = GetMeErrors[401];

client.setConfig({
  baseUrl: '',
  credentials: 'include',
});

export class ApiError extends Error {
  readonly status: number;
  readonly problem?: ProblemDetails;

  constructor(message: string, status: number, problem?: ProblemDetails) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

function unwrap<T>(result: { data?: T; error?: unknown; response?: Response }): T {
  if (!result.error && result.data !== undefined) {
    return result.data;
  }

  const status = result.response?.status ?? 500;
  const problem =
    typeof result.error === 'object' && result.error !== null
      ? (result.error as ProblemDetails)
      : undefined;

  const firstFieldError = problem?.errors?.[0]?.message;
  const message =
    firstFieldError ??
    problem?.detail ??
    problem?.title ??
    'Ocurrió un error al comunicarnos con el servidor.';

  throw new ApiError(message, status, problem);
}

export async function fetchCurrentUser() {
  return unwrap(await getMe({ client }));
}

export async function fetchApiHealth() {
  const result = await getHealth({ client });
  if (result.error || !result.data) {
    return null;
  }
  return result.data;
}

export async function fetchOrganizationConfig(): Promise<OrganizationConfigResponse> {
  return unwrap(await getOrganizationConfig({ client }));
}

export async function saveOrganizationConfig(
  body: UpdateOrganizationConfigData['body'],
): Promise<OrganizationConfigResponse> {
  return unwrap(await updateOrganizationConfig({ client, body }));
}

export async function fetchVoucherSeries() {
  return unwrap(await listVoucherSeries({ client }));
}

export async function createVoucherSeriesItem(body: CreateVoucherSeriesData['body']) {
  return unwrap(await createVoucherSeries({ client, body }));
}

export async function patchVoucherSeriesItem(id: string, body: UpdateVoucherSeriesData['body']) {
  return unwrap(await updateVoucherSeries({ client, path: { id }, body }));
}

export async function closeVoucherSeriesItem(id: string, body: CloseVoucherSeriesData['body']) {
  return unwrap(await closeVoucherSeries({ client, path: { id }, body }));
}

export async function fetchTaxRates() {
  return unwrap(await listTaxRates({ client }));
}

export async function createTaxRateItem(body: CreateTaxRateData['body']) {
  return unwrap(await createTaxRate({ client, body }));
}

export async function fetchLegalThresholds() {
  return unwrap(await listLegalThresholds({ client }));
}

export async function createLegalThresholdItem(body: CreateLegalThresholdData['body']) {
  return unwrap(await createLegalThreshold({ client, body }));
}

export async function fetchAuditLog(params?: {
  entityType?: string;
  limit?: number;
  cursor?: string;
}) {
  return unwrap(
    await listConfigAuditLog({
      client,
      query: {
        entityType: params?.entityType,
        limit: params?.limit ?? 20,
        cursor: params?.cursor,
      },
    }),
  );
}

export async function revertAuditLogItem(id: string, reason?: string): Promise<ConfigAuditLogItem> {
  return unwrap(
    await revertConfigAuditLog({
      client,
      path: { id },
      body: reason ? { reason } : undefined,
    }),
  );
}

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

export async function fetchCounterparties(params?: {
  role?: 'customer' | 'supplier';
  q?: string;
  activeOnly?: boolean;
  limit?: number;
  cursor?: string;
}): Promise<ListCounterpartiesResponse> {
  return unwrap(
    await listCounterparties({
      client,
      query: {
        role: params?.role,
        q: params?.q?.trim() || undefined,
        activeOnly: params?.activeOnly ? 'true' : undefined,
        limit: params?.limit ?? 25,
        cursor: params?.cursor,
      },
    }),
  );
}

export async function fetchCounterparty(id: string): Promise<Counterparty> {
  return unwrap(await getCounterparty({ client, path: { id } }));
}

export async function createCounterpartyItem(
  body: CreateCounterpartyData['body'],
): Promise<Counterparty> {
  return unwrap(await createCounterparty({ client, body }));
}

export async function updateCounterpartyItem(
  id: string,
  body: UpdateCounterpartyData['body'],
): Promise<Counterparty> {
  return unwrap(await updateCounterparty({ client, path: { id }, body }));
}

export async function fetchSaleFormContext(): Promise<SaleFormContext> {
  return unwrap(await getSaleFormContext({ client }));
}

export async function checkSaleNumberStatus(
  query: CheckSaleNumberData['query'],
): Promise<CheckSaleNumberResult> {
  return unwrap(await checkSaleNumber({ client, query }));
}

export async function fetchSales(params?: {
  from?: string;
  to?: string;
  status?: 'draft' | 'confirmed' | 'voided';
  q?: string;
  limit?: number;
  cursor?: string;
}): Promise<ListSalesResponse> {
  return unwrap(
    await listSales({
      client,
      query: {
        from: params?.from || undefined,
        to: params?.to || undefined,
        status: params?.status || undefined,
        q: params?.q?.trim() || undefined,
        limit: params?.limit ?? 25,
        cursor: params?.cursor,
      },
    }),
  );
}

export async function fetchSale(id: string): Promise<Sale> {
  return unwrap(await getSale({ client, path: { id } }));
}

export async function createSaleItem(body: CreateSaleData['body']): Promise<CreateSaleResult> {
  return unwrap(await createSale({ client, body }));
}

export async function voidGapSaleItem(body: VoidGapSaleData['body']): Promise<Sale> {
  return unwrap(await voidGapSale({ client, body }));
}

export async function voidSaleItem(id: string, reason?: string): Promise<Sale> {
  return unwrap(
    await voidSale({
      client,
      path: { id },
      body: reason?.trim() ? { reason: reason.trim() } : {},
    }),
  );
}
