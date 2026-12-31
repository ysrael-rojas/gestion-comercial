import {
  type GetReportData,
  type GetReportJobStatusResponse,
  type GetReportResponse,
  getReport,
  getReportJobStatus,
  type StartReportExportData,
  type StartReportExportResponse,
  startReportExport,
} from '@gestion-comercial/api-client';
import { fetchBinaryFile } from '../download';
import { client, unwrap } from './client';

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
  return fetchBinaryFile(
    `/api/v1/reports/jobs/${encodeURIComponent(jobId)}/download`,
    fallbackFileName,
    'No pudimos descargar el archivo del reporte.',
  );
}
