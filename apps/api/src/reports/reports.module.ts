import { Module } from '@nestjs/common';
import { AuthContextModule } from '../auth/auth-context.module.js';
import { ExcelJsSpreadsheetExporter, SPREADSHEET_EXPORTER } from './excel-exporter.adapter.js';
import { PdfExporterService } from './pdf-exporter.service.js';
import { ReportJobsService } from './report-jobs.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsQueryService } from './reports-query.service.js';

@Module({
  imports: [AuthContextModule],
  controllers: [ReportsController],
  providers: [
    ReportsQueryService,
    PdfExporterService,
    {
      provide: SPREADSHEET_EXPORTER,
      useClass: ExcelJsSpreadsheetExporter,
    },
    ReportJobsService,
  ],
  exports: [ReportsQueryService, ReportJobsService],
})
export class ReportsModule {}
