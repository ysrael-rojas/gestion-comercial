import type { HealthResponse } from '@gestion-comercial/contract';
import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';

@Controller('health')
export class HealthController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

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
}
