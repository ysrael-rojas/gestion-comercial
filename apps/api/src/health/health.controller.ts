import type {
  HealthLiveResponse,
  HealthReadyResponse,
  HealthResponse,
} from '@gestion-comercial/contract';
import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';
import { ReportJobsService } from '../reports/report-jobs.service.js';

@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ReportJobsService) private readonly reportJobs: ReportJobsService,
  ) {}

  @Get()
  @AllowAnonymous()
  async getHealth(): Promise<HealthResponse> {
    try {
      await this.database.db.execute(sql`SELECT 1`);
      return {
        status: 'ok',
        db: 'up',
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException('Base de datos no disponible.');
    }
  }

  @Get('live')
  @AllowAnonymous()
  getLive(): HealthLiveResponse {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @AllowAnonymous()
  async getReady(): Promise<HealthReadyResponse> {
    let dbUp = false;
    try {
      await this.database.db.execute(sql`SELECT 1`);
      dbUp = true;
    } catch {
      dbUp = false;
    }
    const jobsUp = this.reportJobs.isReady();
    if (!dbUp || !jobsUp) {
      throw new ServiceUnavailableException({
        status: 'error',
        db: dbUp ? 'up' : 'down',
        jobs: jobsUp ? 'up' : 'down',
        message: 'El servicio todavía no está listo para recibir tráfico.',
      });
    }
    return {
      status: 'ok',
      db: 'up',
      jobs: 'up',
      timestamp: new Date().toISOString(),
    };
  }
}
