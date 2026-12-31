import {
  type CheckPurchaseNumberData,
  type CheckPurchaseNumberResponse,
  type CheckSaleNumberData,
  type CheckSaleNumberResponse,
  type CreateCounterpartyData,
  type CreatePurchaseData,
  type CreatePurchaseResponse,
  type CreateSaleData,
  type CreateSaleResponse,
  checkPurchaseNumber,
  checkSaleNumber,
  createCounterparty,
  createPurchase,
  createSale,
  type GetCounterpartyResponse,
  type GetPurchaseFormContextResponse,
  type GetPurchaseResponse,
  type GetSaleFormContextResponse,
  type GetSaleResponse,
  getCounterparty,
  getPurchase,
  getPurchaseFormContext,
  getSale,
  getSaleFormContext,
  type ListCounterpartiesResponse,
  type ListPurchasesResponse,
  type ListSalesResponse,
  type ListSupplierPurchaseSeriesResponse,
  listCounterparties,
  listPurchases,
  listSales,
  listSupplierPurchaseSeries,
  type PayPurchaseData,
  type PayPurchaseResponse,
  payPurchase,
  type UpdateCounterpartyData,
  updateCounterparty,
  type VoidGapSaleData,
  type VoidPurchaseResponse,
  voidGapSale,
  voidPurchase,
  voidSale,
} from '@gestion-comercial/api-client';
import { client, unwrap } from './client';

export type Counterparty = GetCounterpartyResponse;
export type Sale = ListSalesResponse['items'][number];
export type SaleDetail = GetSaleResponse;
export type CreateSaleResult = CreateSaleResponse;
export type SaleNumberWarning = CreateSaleResponse['warnings'][number];
export type CheckSaleNumberResult = CheckSaleNumberResponse;
export type SaleFormContext = GetSaleFormContextResponse;
export type Purchase = ListPurchasesResponse['items'][number];
export type PurchaseDetail = GetPurchaseResponse;
export type PurchaseFormContext = GetPurchaseFormContextResponse;
export type SupplierPurchaseSeriesItem = ListSupplierPurchaseSeriesResponse['items'][number];
export type CheckPurchaseNumberResult = CheckPurchaseNumberResponse;
export type CreatePurchaseResult = CreatePurchaseResponse;
export type PayPurchaseResult = PayPurchaseResponse;
export type VoidPurchaseResult = VoidPurchaseResponse;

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
