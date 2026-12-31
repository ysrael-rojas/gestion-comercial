import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import type {
  ReportDatePreset,
  ReportExportFormat,
  ReportJobStatus,
  ReportJobStatusResponse,
  ReportType,
  StartReportExportBody,
  StartReportExportResponse,
} from '@gestion-comercial/contract';
import { businessDate, resolveReportDateRange } from '@gestion-comercial/domain';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import type { TenantContext } from '../auth/tenant-context.js';
import { DATABASE_URL_TOKEN } from '../db/database.service.js';
import { SPREADSHEET_EXPORTER, type SpreadsheetExporter } from './excel-exporter.adapter.js';
import { PdfExporterService } from './pdf-exporter.service.js';
import { mapReportToPdf, mapReportToSpreadsheet } from './report-export.mapper.js';
import { REPORT_METADATA } from './reports-labels.js';
import { ReportsQueryService } from './reports-query.service.js';

const REPORT_EXPORT_QUEUE = 'report-export';
const ARTIFACT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const GENERIC_EXPORT_ERROR_MESSAGE =
  'No pudimos generar el archivo del reporte. Vuelve a intentarlo.';

function resolveArtifactRootDir(): string {
  const configured = process.env.REPORTS_ARTIFACT_DIR?.trim();
  return configured ? resolve(configured) : resolve(tmpdir(), 'gestion-comercial-reports');
}

interface ReportExportJobPayload {
  organizationId: string;
  requestedByUserId: string;
  reportType: ReportType;
  format: ReportExportFormat;
  preset: ReportDatePreset;
  from: string;
  to: string;
}

interface ReportExportJobOutput {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  relativePath: string;
}

function mapBossState(
  state: 'created' | 'retry' | 'active' | 'completed' | 'cancelled' | 'failed',
): ReportJobStatus {
  switch (state) {
    case 'created':
    case 'retry':
      return 'queued';
    case 'active':
      return 'processing';
    case 'completed':
      return 'completed';
    case 'cancelled':
    case 'failed':
      return 'failed';
  }
}

function getMimeType(format: ReportExportFormat): string {
  return format === 'pdf'
    ? 'application/pdf'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

function sanitizeOutputError(output: unknown): string | null {
  if (!output) {
    return null;
  }
  return GENERIC_EXPORT_ERROR_MESSAGE;
}

@Injectable()
export class ReportJobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportJobsService.name);
  private boss: PgBoss | null = null;
  private initPromise: Promise<void> | null = null;

  constructor(
    @Inject(DATABASE_URL_TOKEN) private readonly databaseUrl: string,
    @Inject(ReportsQueryService) private readonly queryService: ReportsQueryService,
    @Inject(PdfExporterService) private readonly pdfExporter: PdfExporterService,
    @Inject(SPREADSHEET_EXPORTER) private readonly spreadsheetExporter: SpreadsheetExporter,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureStarted();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.boss) {
      const instance = this.boss;
      this.boss = null;
      this.initPromise = null;
      await instance.stop({ graceful: true, timeout: 5000 }).catch((err: unknown) => {
        this.logger.warn(
          `Failed to stop pg-boss cleanly: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }
  }

  isReady(): boolean {
    return this.boss !== null;
  }

  private async ensureStarted(): Promise<PgBoss> {
    if (this.boss) {
      return this.boss;
    }
    if (!this.initPromise) {
      this.initPromise = this.initializeBoss();
    }
    await this.initPromise;
    if (!this.boss) {
      throw new InternalServerErrorException('El procesador de exportaciones no está disponible.');
    }
    return this.boss;
  }

  private async initializeBoss(): Promise<void> {
    await mkdir(resolveArtifactRootDir(), { recursive: true, mode: 0o700 });

    const boss = new PgBoss({
      connectionString: this.databaseUrl,
      schema: 'pgboss',
      createSchema: false,
      migrate: true,
      supervise: true,
      schedule: false,
      persistWarnings: false,
      max: 4,
      connectionTimeoutMillis: 10_000,
    });

    boss.on('error', (err) => {
      this.logger.error(`pg-boss error: ${err.message}`);
    });

    await boss.start();
    await boss.createQueue(REPORT_EXPORT_QUEUE, {
      retryLimit: 0,
      expireInSeconds: 300,
      deleteAfterSeconds: 86_400,
      retentionSeconds: 86_400,
    });

    await boss.work<ReportExportJobPayload, ReportExportJobOutput>(
      REPORT_EXPORT_QUEUE,
      {
        localConcurrency: 2,
        batchSize: 1,
        pollingIntervalSeconds: 0.5,
      },
      async (jobs) => {
        const job = jobs[0];
        if (!job) {
          throw new Error('Empty job batch');
        }
        return this.processExportJob(job.id, job.data);
      },
    );

    this.boss = boss;
  }

  private async processExportJob(
    jobId: string,
    payload: ReportExportJobPayload,
  ): Promise<ReportExportJobOutput> {
    const report = await this.queryService.buildReport(payload.organizationId, payload.reportType, {
      preset: payload.preset,
      from: payload.from,
      to: payload.to,
    });

    const buffer =
      payload.format === 'pdf'
        ? await this.pdfExporter.exportPdf(mapReportToPdf(report))
        : await this.spreadsheetExporter.exportWorkbook(mapReportToSpreadsheet(report));

    const meta = REPORT_METADATA[payload.reportType];
    const ext = payload.format === 'pdf' ? 'pdf' : 'xlsx';
    const fileName = `${meta.fileSlug}-${payload.from}-a-${payload.to}.${ext}`;
    const artifactRootDir = resolveArtifactRootDir();
    const orgDir = resolve(artifactRootDir, payload.organizationId);
    await mkdir(orgDir, { recursive: true, mode: 0o700 });

    const relativePath = join(payload.organizationId, `${jobId}.${ext}`);
    const fullPath = resolve(artifactRootDir, relativePath);
    if (!fullPath.startsWith(`${orgDir}${sep}`)) {
      throw new Error('Invalid artifact path');
    }

    await writeFile(fullPath, buffer);
    await this.cleanupStaleArtifacts(orgDir).catch(() => undefined);

    return {
      fileName,
      mimeType: getMimeType(payload.format),
      sizeBytes: buffer.byteLength,
      relativePath,
    };
  }

  private async cleanupStaleArtifacts(orgDir: string): Promise<void> {
    const entries = await readdir(orgDir, { withFileTypes: true });
    const cutoff = Date.now() - ARTIFACT_TTL_MS;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const filePath = join(orgDir, entry.name);
      const info = await stat(filePath);
      if (info.mtimeMs < cutoff) {
        await unlink(filePath).catch(() => undefined);
      }
    }
  }

  async startExport(
    tenant: TenantContext,
    reportType: ReportType,
    body: StartReportExportBody,
  ): Promise<StartReportExportResponse> {
    if (tenant.role !== 'admin' && tenant.role !== 'accountant') {
      throw new ForbiddenException('Tu perfil no tiene permiso para exportar reportes.');
    }

    const today = businessDate(new Date());
    const defaultPreset = reportType === 'cash-today' ? 'today' : 'this_month';

    let range: ReturnType<typeof resolveReportDateRange>;
    try {
      range = resolveReportDateRange({
        preset: body.preset ?? (body.from || body.to ? 'custom' : defaultPreset),
        from: body.from,
        to: body.to,
        referenceDate: today,
      });
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'El rango de fechas del reporte no es válido.',
      );
    }

    const boss = await this.ensureStarted();
    const payload: ReportExportJobPayload = {
      organizationId: tenant.organizationId,
      requestedByUserId: tenant.userId,
      reportType,
      format: body.format,
      preset: range.preset,
      from: range.from,
      to: range.to,
    };

    const jobId = await boss.send(REPORT_EXPORT_QUEUE, payload, {
      retryLimit: 0,
      expireInSeconds: 300,
    });

    if (!jobId) {
      throw new InternalServerErrorException('No pudimos iniciar la exportación del reporte.');
    }

    return {
      jobId,
      status: 'queued',
      reportType,
      format: body.format,
      from: range.from,
      to: range.to,
      createdAt: new Date().toISOString(),
    };
  }

  private async getAuthorizedJob(tenant: TenantContext, jobId: string) {
    const boss = await this.ensureStarted();
    const matches = await boss.findJobs<ReportExportJobPayload>(REPORT_EXPORT_QUEUE, {
      id: jobId,
      limit: 1,
    });
    const job = matches[0];
    if (!job || job.data?.organizationId !== tenant.organizationId) {
      throw new NotFoundException('No encontramos esa exportación en tu empresa.');
    }
    return job;
  }

  async getJobStatus(tenant: TenantContext, jobId: string): Promise<ReportJobStatusResponse> {
    const job = await this.getAuthorizedJob(tenant, jobId);
    const status = mapBossState(job.state);
    const output =
      status === 'completed' ? (job.output as unknown as ReportExportJobOutput | null) : null;

    return {
      jobId: job.id,
      status,
      reportType: job.data.reportType,
      format: job.data.format,
      from: job.data.from,
      to: job.data.to,
      fileName: output?.fileName ?? null,
      mimeType: output?.mimeType ?? null,
      sizeBytes: output?.sizeBytes ?? null,
      errorMessage:
        status === 'failed'
          ? (sanitizeOutputError(job.output) ?? 'No pudimos preparar el archivo.')
          : null,
      createdAt: job.createdOn.toISOString(),
      completedAt: job.completedOn ? job.completedOn.toISOString() : null,
    };
  }

  async getDownloadArtifact(
    tenant: TenantContext,
    jobId: string,
  ): Promise<{ buffer: Buffer; fileName: string; mimeType: string }> {
    const job = await this.getAuthorizedJob(tenant, jobId);
    const status = mapBossState(job.state);

    if (status !== 'completed') {
      throw new BadRequestException(
        'El archivo todavía se está preparando. Intenta en unos segundos.',
      );
    }

    const output = job.output as unknown as ReportExportJobOutput | null;
    if (!output?.relativePath || !output.fileName || !output.mimeType) {
      throw new NotFoundException('El archivo exportado ya no está disponible.');
    }

    const artifactRootDir = resolveArtifactRootDir();
    const orgDir = resolve(artifactRootDir, tenant.organizationId);
    const fullPath = resolve(artifactRootDir, output.relativePath);
    if (!fullPath.startsWith(`${orgDir}${sep}`)) {
      throw new NotFoundException('El archivo exportado ya no está disponible.');
    }

    try {
      const buffer = await readFile(fullPath);
      return {
        buffer,
        fileName: output.fileName,
        mimeType: output.mimeType,
      };
    } catch {
      throw new NotFoundException('El archivo exportado expiró o fue limpiado.');
    }
  }
}
