import {
  type BatchPayObligationsData,
  type BatchPayObligationsResponse,
  batchPayObligations,
  type CheckPurchaseNumberData,
  type CheckPurchaseNumberResponse,
  type CheckSaleNumberData,
  type CheckSaleNumberResponse,
  type CloseCashSessionData,
  type CloseCashSessionResponse,
  type CloseVoucherSeriesData,
  type CompleteSetupResponse,
  type CreateAccountData,
  type CreateCounterpartyData,
  type CreateLedgerEntryData,
  type CreateLegalThresholdData,
  type CreateOrganizationUserData,
  type CreatePaymentData,
  type CreatePaymentResponse,
  type CreatePurchaseData,
  type CreatePurchaseResponse,
  type CreateSaleData,
  type CreateSaleResponse,
  type CreateTaxRateData,
  type CreateVoucherSeriesData,
  checkPurchaseNumber,
  checkSaleNumber,
  client,
  closeCashSession,
  closeVoucherSeries,
  completeSetup,
  createAccount,
  createCounterparty,
  createLedgerEntry,
  createLegalThreshold,
  createOrganizationUser,
  createPayment,
  createPurchase,
  createSale,
  createTaxRate,
  createVoucherSeries,
  type GetCounterpartyResponse,
  type GetCurrentCashSessionResponse,
  type GetDashboardTodayResponse,
  type GetMeErrors,
  type GetMeResponse,
  type GetOrganizationConfigResponse,
  type GetPaymentMethodsConfigResponse,
  type GetPaymentReceiptResponse,
  type GetPurchaseFormContextResponse,
  type GetPurchaseResponse,
  type GetReportData,
  type GetReportJobStatusResponse,
  type GetReportResponse,
  type GetSaleFormContextResponse,
  type GetSaleResponse,
  type GetSellerTodayResponse,
  type GetSetupStatusResponse,
  getCounterparty,
  getCurrentCashSession,
  getDashboardToday,
  getHealth,
  getMe,
  getOrganizationConfig,
  getPaymentMethodsConfig,
  getPaymentReceipt,
  getPurchase,
  getPurchaseFormContext,
  getReport,
  getReportJobStatus,
  getSale,
  getSaleFormContext,
  getSellerToday,
  getSetupStatus,
  type ListAccountsResponse,
  type ListCashSessionsResponse,
  type ListConfigAuditLogResponse,
  type ListCounterpartiesResponse,
  type ListDashboardMovementsData,
  type ListDashboardMovementsResponse,
  type ListLedgerEntriesResponse,
  type ListLegalThresholdsResponse,
  type ListObligationsData,
  type ListObligationsResponse,
  type ListOrganizationUsersResponse,
  type ListPaymentReceiptsResponse,
  type ListPaymentsResponse,
  type ListPurchasesResponse,
  type ListSalesResponse,
  type ListSupplierPurchaseSeriesResponse,
  type ListVoucherSeriesResponse,
  listAccounts,
  listCashSessions,
  listConfigAuditLog,
  listCounterparties,
  listDashboardMovements,
  listLedgerEntries,
  listLegalThresholds,
  listObligations,
  listOrganizationUsers,
  listPaymentReceipts,
  listPayments,
  listPurchases,
  listSales,
  listSupplierPurchaseSeries,
  listTaxRates,
  listVoucherSeries,
  type OpenCashSessionData,
  type OpenCashSessionResponse,
  openCashSession,
  type PayObligationData,
  type PayObligationResponse,
  type PayPurchaseData,
  type PayPurchaseResponse,
  payObligation,
  payPurchase,
  type ReversePaymentResponse,
  reversePayment,
  revertConfigAuditLog,
  type StartReportExportData,
  type StartReportExportResponse,
  startReportExport,
  type UpdateAccountData,
  type UpdateCounterpartyData,
  type UpdateOrganizationConfigData,
  type UpdateOrganizationUserData,
  type UpdatePaymentMethodsConfigData,
  type UpdateVoucherSeriesData,
  updateAccount,
  updateCounterparty,
  updateOrganizationConfig,
  updateOrganizationUser,
  updatePaymentMethodsConfig,
  updateVoucherSeries,
  type VoidGapSaleData,
  type VoidPurchaseResponse,
  voidGapSale,
  voidPurchase,
  voidSale,
} from '@gestion-comercial/api-client';

export type MeResponse = GetMeResponse;
export type OrganizationConfigResponse = GetOrganizationConfigResponse;
export type VoucherSeries = ListVoucherSeriesResponse['items'][number];
export type LegalThreshold = ListLegalThresholdsResponse['items'][number];
export type TaxRate = Awaited<ReturnType<typeof fetchTaxRates>>['items'][number];
export type ConfigAuditLogItem = ListConfigAuditLogResponse['items'][number];
export type AccountWithBalance = ListAccountsResponse['items'][number];
export type LedgerEntry = ListLedgerEntriesResponse['items'][number];
export type Counterparty = GetCounterpartyResponse;
export type Sale = ListSalesResponse['items'][number];
export type SaleDetail = GetSaleResponse;
export type CreateSaleResult = CreateSaleResponse;
export type SaleNumberWarning = CreateSaleResponse['warnings'][number];
export type CheckSaleNumberResult = CheckSaleNumberResponse;
export type SaleFormContext = GetSaleFormContextResponse;
export type PaymentMethodsConfig = GetPaymentMethodsConfigResponse;
export type PaymentMethodConfigItem = GetPaymentMethodsConfigResponse['items'][number];
export type Payment = ListPaymentsResponse['items'][number];
export type CreatePaymentResult = CreatePaymentResponse;
export type ReversePaymentResult = ReversePaymentResponse;
export type SellerToday = GetSellerTodayResponse;
export type SellerTodaySaleItem = GetSellerTodayResponse['recentSales'][number];
export type CurrentCashSession = GetCurrentCashSessionResponse;
export type CashSession = OpenCashSessionResponse;
export type CashSessionBreakdown = NonNullable<GetCurrentCashSessionResponse['breakdown']>;
export type CashBoxSummary = GetCurrentCashSessionResponse['cashBoxes'][number];
export type CloseCashSessionResult = CloseCashSessionResponse;
export type ListCashSessionsResult = ListCashSessionsResponse;
export type Purchase = ListPurchasesResponse['items'][number];
export type PurchaseDetail = GetPurchaseResponse;
export type PurchaseFormContext = GetPurchaseFormContextResponse;
export type SupplierPurchaseSeriesItem = ListSupplierPurchaseSeriesResponse['items'][number];
export type CheckPurchaseNumberResult = CheckPurchaseNumberResponse;
export type CreatePurchaseResult = CreatePurchaseResponse;
export type PayPurchaseResult = PayPurchaseResponse;
export type VoidPurchaseResult = VoidPurchaseResponse;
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

  const status = result.response ? result.response.status : 0;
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
  page?: number;
}) {
  return unwrap(
    await listConfigAuditLog({
      client,
      query: {
        entityType: params?.entityType,
        limit: params?.limit ?? 20,
        cursor: params?.cursor,
        page: params?.page,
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

export async function fetchCounterparties(params?: {
  role?: 'customer' | 'supplier';
  q?: string;
  activeOnly?: boolean;
  limit?: number;
  cursor?: string;
  page?: number;
  sortBy?: 'legalName' | 'documentNumber' | 'isActive' | 'createdAt';
  sortDir?: 'asc' | 'desc';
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
        page: params?.page,
        sortBy: params?.sortBy,
        sortDir: params?.sortDir,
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
  paymentCondition?: 'cash' | 'credit';
  paymentStatus?: 'paid' | 'partial' | 'pending' | 'overdue' | 'voided';
  q?: string;
  limit?: number;
  cursor?: string;
  page?: number;
  sortBy?: 'issueDate' | 'voucherNumber' | 'counterparty' | 'total' | 'status';
  sortDir?: 'asc' | 'desc';
}): Promise<ListSalesResponse> {
  return unwrap(
    await listSales({
      client,
      query: {
        from: params?.from || undefined,
        to: params?.to || undefined,
        status: params?.status || undefined,
        paymentCondition: params?.paymentCondition || undefined,
        paymentStatus: params?.paymentStatus || undefined,
        q: params?.q?.trim() || undefined,
        limit: params?.limit ?? 25,
        cursor: params?.cursor,
        page: params?.page,
        sortBy: params?.sortBy,
        sortDir: params?.sortDir,
      },
    }),
  );
}

export async function fetchSale(id: string): Promise<SaleDetail> {
  return unwrap(await getSale({ client, path: { id } }));
}

export async function createSaleItem(
  body: CreateSaleData['body'],
  idempotencyKey?: string,
): Promise<CreateSaleResult> {
  return unwrap(
    await createSale({
      client,
      headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : undefined,
      body,
    }),
  );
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

export async function fetchPaymentMethodsConfig(): Promise<PaymentMethodsConfig> {
  return unwrap(await getPaymentMethodsConfig({ client }));
}

export async function savePaymentMethodsConfig(
  body: UpdatePaymentMethodsConfigData['body'],
): Promise<PaymentMethodsConfig> {
  return unwrap(await updatePaymentMethodsConfig({ client, body }));
}

export async function fetchPayments(params?: {
  saleId?: string;
  purchaseId?: string;
  direction?: 'in' | 'out';
  status?: 'settled' | 'reversed';
  limit?: number;
  cursor?: string;
}): Promise<ListPaymentsResponse> {
  return unwrap(
    await listPayments({
      client,
      query: {
        saleId: params?.saleId,
        purchaseId: params?.purchaseId,
        direction: params?.direction,
        status: params?.status,
        limit: params?.limit ?? 25,
        cursor: params?.cursor,
      },
    }),
  );
}

export async function createPaymentItem(
  idempotencyKey: string,
  body: CreatePaymentData['body'],
): Promise<CreatePaymentResult> {
  return unwrap(
    await createPayment({
      client,
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body,
    }),
  );
}

export async function reversePaymentItem(
  id: string,
  idempotencyKey: string,
  reason?: string,
): Promise<ReversePaymentResult> {
  return unwrap(
    await reversePayment({
      client,
      path: { id },
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body: reason?.trim() ? { reason: reason.trim() } : {},
    }),
  );
}

export async function fetchSellerToday(): Promise<SellerToday> {
  return unwrap(await getSellerToday({ client }));
}

export type PaymentReceipt = GetPaymentReceiptResponse;
export type ListPaymentReceiptsResult = ListPaymentReceiptsResponse;

export async function fetchPaymentReceipts(params?: {
  saleId?: string;
  purchaseId?: string;
  direction?: 'in' | 'out';
  status?: 'issued' | 'voided';
  limit?: number;
  cursor?: string;
}): Promise<ListPaymentReceiptsResult> {
  return unwrap(
    await listPaymentReceipts({
      client,
      query: {
        saleId: params?.saleId,
        purchaseId: params?.purchaseId,
        direction: params?.direction,
        status: params?.status,
        limit: params?.limit ?? 25,
        cursor: params?.cursor,
      },
    }),
  );
}

export async function fetchPaymentReceipt(id: string): Promise<PaymentReceipt> {
  return unwrap(await getPaymentReceipt({ client, path: { id } }));
}

export async function downloadPaymentReceiptPdf(
  id: string,
  fallbackFileName: string,
): Promise<void> {
  const response = await fetch(
    `/api/v1/payment-receipts/${encodeURIComponent(id)}/pdf?download=1`,
    {
      method: 'GET',
      credentials: 'include',
    },
  );

  if (!response.ok) {
    let problem: ProblemDetails | undefined;
    try {
      problem = (await response.json()) as ProblemDetails;
    } catch {
      problem = undefined;
    }
    throw new ApiError(
      problem?.detail ?? problem?.title ?? 'No pudimos descargar el recibo en PDF.',
      response.status,
      problem,
    );
  }

  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const fileName = match?.[1] ?? fallbackFileName;
  const blob = await response.blob();

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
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

export async function fetchPurchaseFormContext(): Promise<PurchaseFormContext> {
  return unwrap(await getPurchaseFormContext({ client }));
}

export async function fetchSupplierPurchaseSeries(
  supplierId: string,
  voucherType?: '01' | '03' | '07' | '08' | '12',
): Promise<ListSupplierPurchaseSeriesResponse> {
  return unwrap(
    await listSupplierPurchaseSeries({
      client,
      path: { id: supplierId },
      query: voucherType ? { voucherType } : undefined,
    }),
  );
}

export async function checkPurchaseNumberStatus(
  query: CheckPurchaseNumberData['query'],
): Promise<CheckPurchaseNumberResult> {
  return unwrap(await checkPurchaseNumber({ client, query }));
}

export async function fetchPurchases(params?: {
  from?: string;
  to?: string;
  supplierId?: string;
  status?: 'draft' | 'confirmed' | 'voided';
  paymentCondition?: 'cash' | 'credit';
  paymentStatus?: 'paid' | 'partial' | 'pending' | 'overdue' | 'voided';
  q?: string;
  limit?: number;
  cursor?: string;
  page?: number;
  sortBy?: 'issueDate' | 'voucherNumber' | 'supplier' | 'total' | 'status';
  sortDir?: 'asc' | 'desc';
}): Promise<ListPurchasesResponse> {
  return unwrap(
    await listPurchases({
      client,
      query: {
        from: params?.from || undefined,
        to: params?.to || undefined,
        supplierId: params?.supplierId || undefined,
        status: params?.status || undefined,
        paymentCondition: params?.paymentCondition || undefined,
        paymentStatus: params?.paymentStatus || undefined,
        q: params?.q?.trim() || undefined,
        limit: params?.limit ?? 25,
        cursor: params?.cursor,
        page: params?.page,
        sortBy: params?.sortBy,
        sortDir: params?.sortDir,
      },
    }),
  );
}

export async function fetchPurchase(id: string): Promise<PurchaseDetail> {
  return unwrap(await getPurchase({ client, path: { id } }));
}

export async function createPurchaseItem(
  body: CreatePurchaseData['body'],
  idempotencyKey?: string,
): Promise<CreatePurchaseResult> {
  return unwrap(
    await createPurchase({
      client,
      headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : undefined,
      body,
    }),
  );
}

export async function payPurchaseItem(
  id: string,
  idempotencyKey: string,
  body: PayPurchaseData['body'],
): Promise<PayPurchaseResult> {
  return unwrap(
    await payPurchase({
      client,
      path: { id },
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body,
    }),
  );
}

export async function voidPurchaseItem(id: string, reason?: string): Promise<VoidPurchaseResult> {
  return unwrap(
    await voidPurchase({
      client,
      path: { id },
      body: reason?.trim() ? { reason: reason.trim() } : {},
    }),
  );
}

export type DashboardToday = GetDashboardTodayResponse;
export type DashboardMovementItem = ListDashboardMovementsResponse['items'][number];
export type DashboardMovementList = ListDashboardMovementsResponse;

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

export type ObligationListResponse = ListObligationsResponse;
export type ObligationListItem = ListObligationsResponse['items'][number];
export type ObligationPaymentSummary = ObligationListItem['allocations'][number];
export type PayObligationResult = PayObligationResponse;
export type BatchPayObligationsResult = BatchPayObligationsResponse;

export async function fetchObligations(
  query: ListObligationsData['query'],
): Promise<ObligationListResponse> {
  return unwrap(
    await listObligations({
      client,
      query,
    }),
  );
}

export async function payObligationItem(
  id: string,
  idempotencyKey: string,
  body: PayObligationData['body'],
): Promise<PayObligationResult> {
  return unwrap(
    await payObligation({
      client,
      path: { id },
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body,
    }),
  );
}

export async function batchPayObligationsItem(
  idempotencyKey: string,
  body: BatchPayObligationsData['body'],
): Promise<BatchPayObligationsResult> {
  return unwrap(
    await batchPayObligations({
      client,
      headers: {
        'idempotency-key': idempotencyKey,
      },
      body,
    }),
  );
}

export type ReportData = GetReportResponse;
export type ReportTypeSlug = GetReportData['path']['reportType'];
export type ReportDatePresetValue = NonNullable<GetReportData['query']>['preset'];
export type StartReportExportResult = StartReportExportResponse;
export type ReportJobStatusResult = GetReportJobStatusResponse;

export async function fetchReport(
  reportType: ReportTypeSlug,
  query?: GetReportData['query'],
): Promise<ReportData> {
  return unwrap(
    await getReport({
      client,
      path: { reportType },
      query,
    }),
  );
}

export async function startReportExportJob(
  reportType: ReportTypeSlug,
  body: StartReportExportData['body'],
): Promise<StartReportExportResult> {
  return unwrap(
    await startReportExport({
      client,
      path: { reportType },
      body,
    }),
  );
}

export async function fetchReportJobStatus(jobId: string): Promise<ReportJobStatusResult> {
  return unwrap(
    await getReportJobStatus({
      client,
      path: { jobId },
    }),
  );
}

export async function downloadReportJobFile(
  jobId: string,
  fallbackFileName: string,
): Promise<{ blob: Blob; fileName: string }> {
  const response = await fetch(`/api/v1/reports/jobs/${encodeURIComponent(jobId)}/download`, {
    method: 'GET',
    credentials: 'include',
  });

  if (!response.ok) {
    let problem: ProblemDetails | undefined;
    try {
      problem = (await response.json()) as ProblemDetails;
    } catch {
      problem = undefined;
    }
    throw new ApiError(
      problem?.detail ?? problem?.title ?? 'No pudimos descargar el archivo del reporte.',
      response.status,
      problem,
    );
  }

  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const fileName = match?.[1] ?? fallbackFileName;
  const blob = await response.blob();
  return { blob, fileName };
}

export type SetupStatusResponse = GetSetupStatusResponse;
export type CompleteSetupResult = CompleteSetupResponse;
export type OrganizationUser = ListOrganizationUsersResponse['items'][number];
export type ListOrganizationUsersResult = ListOrganizationUsersResponse;

export async function fetchSetupStatus(): Promise<SetupStatusResponse> {
  return unwrap(await getSetupStatus({ client }));
}

export async function completeSetupWizard(): Promise<CompleteSetupResult> {
  return unwrap(await completeSetup({ client }));
}

export async function fetchOrganizationUsers(): Promise<ListOrganizationUsersResult> {
  return unwrap(await listOrganizationUsers({ client }));
}

export async function createOrganizationUserItem(
  body: CreateOrganizationUserData['body'],
): Promise<OrganizationUser> {
  return unwrap(await createOrganizationUser({ client, body }));
}

export async function updateOrganizationUserItem(
  id: string,
  body: UpdateOrganizationUserData['body'],
): Promise<OrganizationUser> {
  return unwrap(await updateOrganizationUser({ client, path: { id }, body }));
}
