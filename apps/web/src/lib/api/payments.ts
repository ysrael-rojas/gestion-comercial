import {
  type BatchPayObligationsData,
  type BatchPayObligationsResponse,
  batchPayObligations,
  type CreatePaymentData,
  type CreatePaymentResponse,
  createPayment,
  type GetPaymentReceiptResponse,
  type GetSellerTodayResponse,
  getPaymentReceipt,
  getSellerToday,
  type ListObligationsData,
  type ListObligationsResponse,
  type ListPaymentReceiptsResponse,
  type ListPaymentsResponse,
  listObligations,
  listPaymentReceipts,
  listPayments,
  type PayObligationData,
  type PayObligationResponse,
  payObligation,
  type ReversePaymentResponse,
  reversePayment,
} from '@gestion-comercial/api-client';
import { fetchBinaryFile, triggerBlobDownload } from '../download';
import { client, unwrap } from './client';

export type Payment = ListPaymentsResponse['items'][number];
export type CreatePaymentResult = CreatePaymentResponse;
export type ReversePaymentResult = ReversePaymentResponse;
export type SellerToday = GetSellerTodayResponse;
export type SellerTodaySaleItem = GetSellerTodayResponse['recentSales'][number];
export type PaymentReceipt = GetPaymentReceiptResponse;
export type ListPaymentReceiptsResult = ListPaymentReceiptsResponse;
export type ObligationListResponse = ListObligationsResponse;
export type ObligationListItem = ListObligationsResponse['items'][number];
export type ObligationPaymentSummary = ObligationListItem['allocations'][number];
export type PayObligationResult = PayObligationResponse;
export type BatchPayObligationsResult = BatchPayObligationsResponse;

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
  const { blob, fileName } = await fetchBinaryFile(
    `/api/v1/payment-receipts/${encodeURIComponent(id)}/pdf?download=1`,
    fallbackFileName,
    'No pudimos descargar el recibo en PDF.',
  );
  triggerBlobDownload(blob, fileName);
}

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
