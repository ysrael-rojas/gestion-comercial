import {
  type CloseVoucherSeriesData,
  type CreateLegalThresholdData,
  type CreateTaxRateData,
  type CreateVoucherSeriesData,
  client,
  closeVoucherSeries,
  createLegalThreshold,
  createTaxRate,
  createVoucherSeries,
  type GetMeErrors,
  type GetMeResponse,
  type GetOrganizationConfigResponse,
  getHealth,
  getMe,
  getOrganizationConfig,
  type ListConfigAuditLogResponse,
  type ListLegalThresholdsResponse,
  type ListVoucherSeriesResponse,
  listConfigAuditLog,
  listLegalThresholds,
  listTaxRates,
  listVoucherSeries,
  revertConfigAuditLog,
  type UpdateOrganizationConfigData,
  type UpdateVoucherSeriesData,
  updateOrganizationConfig,
  updateVoucherSeries,
} from '@gestion-comercial/api-client';

export type MeResponse = GetMeResponse;
export type OrganizationConfigResponse = GetOrganizationConfigResponse;
export type VoucherSeries = ListVoucherSeriesResponse['items'][number];
export type LegalThreshold = ListLegalThresholdsResponse['items'][number];
export type ConfigAuditLogItem = ListConfigAuditLogResponse['items'][number];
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
