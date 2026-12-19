import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type ListPaymentReceiptsQuery,
  ListPaymentReceiptsQuerySchema,
  type ListPaymentReceiptsResponse,
  type PaymentReceipt,
} from '@gestion-comercial/contract';
import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PaymentReceiptsService } from './payment-receipts.service.js';

@Controller('payment-receipts')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class PaymentReceiptsController {
  constructor(
    @Inject(PaymentReceiptsService)
    private readonly paymentReceiptsService: PaymentReceiptsService,
  ) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'Payment' })
  async list(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListPaymentReceiptsQuerySchema)) query: ListPaymentReceiptsQuery,
  ): Promise<ListPaymentReceiptsResponse> {
    return this.paymentReceiptsService.list(tenant, query);
  }

  @Get(':id')
  @CheckAbilities({ action: 'read', subject: 'Payment' })
  async getById(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PaymentReceipt> {
    return this.paymentReceiptsService.getById(tenant, id);
  }

  @Get(':id/pdf')
  @CheckAbilities({ action: 'read', subject: 'Payment' })
  async downloadPdf(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('download') download: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const artifact = await this.paymentReceiptsService.renderPdfBuffer(tenant, id);
    const disposition = download === '1' ? 'attachment' : 'inline';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disposition}; filename="${artifact.fileName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Length', String(artifact.buffer.byteLength));
    res.send(artifact.buffer);
  }
}
