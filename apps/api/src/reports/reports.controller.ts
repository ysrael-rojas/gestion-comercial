import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type GetReportQuery,
  GetReportQuerySchema,
  type ReportDataResponse,
  type ReportJobStatusResponse,
  type ReportType,
  ReportTypeSchema,
  type StartReportExportBody,
  StartReportExportBodySchema,
  type StartReportExportResponse,
} from '@gestion-comercial/contract';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ReportJobsService } from './report-jobs.service.js';
import { ReportsQueryService } from './reports-query.service.js';

@Controller('reports')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class ReportsController {
  constructor(
    @Inject(ReportsQueryService) private readonly reportsQueryService: ReportsQueryService,
    @Inject(ReportJobsService) private readonly reportJobsService: ReportJobsService,
  ) {}

  @Get('jobs/:jobId')
  @CheckAbilities({ action: 'export', subject: 'Report' })
  async getJobStatus(
    @Tenant() tenant: TenantContext,
    @Param('jobId', new ParseUUIDPipe()) jobId: string,
  ): Promise<ReportJobStatusResponse> {
    return this.reportJobsService.getJobStatus(tenant, jobId);
  }

  @Get('jobs/:jobId/download')
  @CheckAbilities({ action: 'export', subject: 'Report' })
  async downloadJob(
    @Tenant() tenant: TenantContext,
    @Param('jobId', new ParseUUIDPipe()) jobId: string,
    @Res() res: Response,
  ): Promise<void> {
    const artifact = await this.reportJobsService.getDownloadArtifact(tenant, jobId);
    res.setHeader('Content-Type', artifact.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${artifact.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(artifact.buffer.byteLength));
    res.send(artifact.buffer);
  }

  @Get(':reportType')
  @CheckAbilities({ action: 'read', subject: 'Report' })
  async getReport(
    @Tenant() tenant: TenantContext,
    @Param('reportType', new ZodValidationPipe(ReportTypeSchema)) reportType: ReportType,
    @Query(new ZodValidationPipe(GetReportQuerySchema)) query: GetReportQuery,
  ): Promise<ReportDataResponse> {
    return this.reportsQueryService.getReport(tenant, reportType, query);
  }

  @Post(':reportType/export')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({
    default: {
      limit: Number(process.env.EXPORT_RATE_LIMIT_MAX ?? 15),
      ttl: 60_000,
    },
  })
  @CheckAbilities({ action: 'export', subject: 'Report' })
  async startExport(
    @Tenant() tenant: TenantContext,
    @Param('reportType', new ZodValidationPipe(ReportTypeSchema)) reportType: ReportType,
    @Body(new ZodValidationPipe(StartReportExportBodySchema)) body: StartReportExportBody,
  ): Promise<StartReportExportResponse> {
    return this.reportJobsService.startExport(tenant, reportType, body);
  }
}
