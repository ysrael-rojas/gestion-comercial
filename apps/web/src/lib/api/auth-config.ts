import {
  type CloseVoucherSeriesData,
  type CompleteSetupResponse,
  type CreateLegalThresholdData,
  type CreateOrganizationUserData,
  type CreateTaxRateData,
  type CreateVoucherSeriesData,
  closeVoucherSeries,
  completeSetup,
  createLegalThreshold,
  createOrganizationUser,
  createTaxRate,
  createVoucherSeries,
  type GetMeResponse,
  type GetOrganizationConfigResponse,
  type GetPaymentMethodsConfigResponse,
  type GetSetupStatusResponse,
  getHealth,
  getMe,
  getOrganizationConfig,
  getPaymentMethodsConfig,
  getSetupStatus,
  type ListConfigAuditLogResponse,
  type ListLegalThresholdsResponse,
  type ListOrganizationUsersResponse,
  type ListTaxRatesResponse,
  type ListVoucherSeriesResponse,
  listConfigAuditLog,
  listLegalThresholds,
  listOrganizationUsers,
  listTaxRates,
  listVoucherSeries,
  revertConfigAuditLog,
  type UpdateOrganizationConfigData,
  type UpdateOrganizationUserData,
  type UpdatePaymentMethodsConfigData,
  type UpdateVoucherSeriesData,
  updateOrganizationConfig,
  updateOrganizationUser,
  updatePaymentMethodsConfig,
  updateVoucherSeries,
} from '@gestion-comercial/api-client';
import { client, unwrap } from './client';

export type MeResponse = GetMeResponse;
export type OrganizationConfigResponse = GetOrganizationConfigResponse;
export type VoucherSeries = ListVoucherSeriesResponse['items'][number];
export type LegalThreshold = ListLegalThresholdsResponse['items'][number];
export type TaxRate = ListTaxRatesResponse['items'][number];
export type ConfigAuditLogItem = ListConfigAuditLogResponse['items'][number];
export type PaymentMethodsConfig = GetPaymentMethodsConfigResponse;
export type PaymentMethodConfigItem = GetPaymentMethodsConfigResponse['items'][number];
export type SetupStatusResponse = GetSetupStatusResponse;
export type CompleteSetupResult = CompleteSetupResponse;
export type OrganizationUser = ListOrganizationUsersResponse['items'][number];
export type ListOrganizationUsersResult = ListOrganizationUsersResponse;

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

export async function fetchPaymentMethodsConfig(): Promise<PaymentMethodsConfig> {
  return unwrap(await getPaymentMethodsConfig({ client }));
}

export async function savePaymentMethodsConfig(
  body: UpdatePaymentMethodsConfigData['body'],
): Promise<PaymentMethodsConfig> {
  return unwrap(await updatePaymentMethodsConfig({ client, body }));
}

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
