'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import type { ReportDatePreset, ReportExportFormat, ReportType } from '@gestion-comercial/domain';
import { useCallback, useEffect, useRef, useState } from 'react';
import { downloadReportJobFile, fetchReportJobStatus, startReportExportJob } from '../../lib/api';

export interface ExportState {
  phase: 'idle' | 'preparing' | 'ready' | 'error';
  reportType: ReportType | null;
  format: ReportExportFormat | null;
  jobId: string | null;
  fileName: string | null;
  message: string | null;
}

const INITIAL_STATE: ExportState = {
  phase: 'idle',
  reportType: null,
  format: null,
  jobId: null,
  fileName: null,
  message: null,
};

function triggerBrowserDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export function useReportExport() {
  const [state, setState] = useState<ExportState>(INITIAL_STATE);
  const activeRunRef = useRef(0);

  useEffect(() => {
    return () => {
      activeRunRef.current += 1;
    };
  }, []);

  const startExport = useCallback(
    async (input: {
      reportType: ReportType;
      format: ReportExportFormat;
      preset: ReportDatePreset;
      from?: string;
      to?: string;
    }) => {
      const runId = activeRunRef.current + 1;
      activeRunRef.current = runId;

      setState({
        phase: 'preparing',
        reportType: input.reportType,
        format: input.format,
        jobId: null,
        fileName: null,
        message: UI_COPY.reports.exportPreparingMessage,
      });

      try {
        const created = await startReportExportJob(input.reportType, {
          format: input.format,
          preset: input.preset,
          from: input.preset === 'custom' ? input.from : undefined,
          to: input.preset === 'custom' ? input.to : undefined,
        });

        if (activeRunRef.current !== runId) return;

        const maxPolls = 120;
        for (let attempt = 0; attempt < maxPolls; attempt += 1) {
          if (activeRunRef.current !== runId) return;

          const statusRes = await fetchReportJobStatus(created.jobId);
          if (activeRunRef.current !== runId) return;

          if (statusRes.status === 'completed') {
            const fallbackName = `reporte-${input.reportType}.${input.format}`;
            const { blob, fileName } = await downloadReportJobFile(created.jobId, fallbackName);
            if (activeRunRef.current !== runId) return;

            triggerBrowserDownload(blob, fileName);
            setState({
              phase: 'ready',
              reportType: input.reportType,
              format: input.format,
              jobId: created.jobId,
              fileName,
              message: UI_COPY.reports.exportReadyMessage,
            });
            return;
          }

          if (statusRes.status === 'failed') {
            setState({
              phase: 'error',
              reportType: input.reportType,
              format: input.format,
              jobId: created.jobId,
              fileName: null,
              message: statusRes.errorMessage ?? UI_COPY.reports.exportFailedMessage,
            });
            return;
          }

          await new Promise((resolve) => setTimeout(resolve, 400));
        }

        setState({
          phase: 'error',
          reportType: input.reportType,
          format: input.format,
          jobId: created.jobId,
          fileName: null,
          message: UI_COPY.reports.exportFailedMessage,
        });
      } catch (err) {
        if (activeRunRef.current !== runId) return;
        setState({
          phase: 'error',
          reportType: input.reportType,
          format: input.format,
          jobId: null,
          fileName: null,
          message: err instanceof Error ? err.message : UI_COPY.reports.exportFailedMessage,
        });
      }
    },
    [],
  );

  const redownload = useCallback(async () => {
    if (!state.jobId || !state.format) return;
    const fallbackName = state.fileName ?? `reporte.${state.format}`;
    const { blob, fileName } = await downloadReportJobFile(state.jobId, fallbackName);
    triggerBrowserDownload(blob, fileName);
  }, [state.fileName, state.format, state.jobId]);

  const reset = useCallback(() => {
    activeRunRef.current += 1;
    setState(INITIAL_STATE);
  }, []);

  return {
    exportState: state,
    startExport,
    redownload,
    reset,
  };
}
