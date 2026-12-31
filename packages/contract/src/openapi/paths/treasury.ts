import { z } from 'zod';
import {
  CashSessionSchema,
  CloseCashSessionBodySchema,
  CloseCashSessionResponseSchema,
  CurrentCashSessionQuerySchema,
  CurrentCashSessionResponseSchema,
  ListCashSessionsQuerySchema,
  ListCashSessionsResponseSchema,
  OpenCashSessionBodySchema,
} from '../../cash-sessions.js';
import {
  BatchPayObligationsBodySchema,
  BatchPayObligationsResponseSchema,
  ListObligationsQuerySchema,
  ListObligationsResponseSchema,
  PayObligationBodySchema,
  PayObligationResponseSchema,
} from '../../obligations.js';
import {
  ListPaymentReceiptsQuerySchema,
  ListPaymentReceiptsResponseSchema,
  PaymentReceiptSchema,
} from '../../payment-receipts.js';
import {
  CreatePaymentBodySchema,
  CreatePaymentResponseSchema,
  ListPaymentsQuerySchema,
  ListPaymentsResponseSchema,
  ReversePaymentBodySchema,
  ReversePaymentResponseSchema,
  SellerTodayResponseSchema,
} from '../../payments.js';
import {
  commonErrorResponses,
  jsonResponse,
  problemResponse,
  requiredIdempotencyHeader,
  secured,
  uuidPathParam,
} from '../helpers.js';

export const treasuryPaths = {
  '/api/v1/payments': {
    get: {
      operationId: 'listPayments',
      tags: ['Cobros'],
      summary: 'Listar cobros registrados (filtrable por venta)',
      security: secured,
      requestParams: { query: ListPaymentsQuerySchema },
      responses: {
        '200': jsonResponse('Listado de cobros', ListPaymentsResponseSchema),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
    post: {
      operationId: 'createPayment',
      tags: ['Cobros'],
      summary: 'Registrar un cobro idempotente sobre una venta existente',
      security: secured,
      requestParams: { header: requiredIdempotencyHeader },
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: CreatePaymentBodySchema,
          },
        },
      },
      responses: {
        '201': jsonResponse('Cobro registrado', CreatePaymentResponseSchema),
        '404': problemResponse('Venta no encontrada'),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/payments/{id}/reverse': {
    post: {
      operationId: 'reversePayment',
      tags: ['Cobros'],
      summary:
        'Revertir un cobro (idempotente, solo Administrador) con contra-movimiento append-only',
      security: secured,
      requestParams: {
        path: uuidPathParam,
        header: requiredIdempotencyHeader,
      },
      requestBody: {
        required: false,
        content: {
          'application/json': {
            schema: ReversePaymentBodySchema,
          },
        },
      },
      responses: {
        '200': jsonResponse('Cobro revertido', ReversePaymentResponseSchema),
        '404': problemResponse('Cobro no encontrado'),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/payment-receipts': {
    get: {
      operationId: 'listPaymentReceipts',
      tags: ['Recibos de pago'],
      summary: 'Listar recibos de pago emitidos o anulados',
      security: secured,
      requestParams: { query: ListPaymentReceiptsQuerySchema },
      responses: {
        '200': jsonResponse('Listado de recibos de pago', ListPaymentReceiptsResponseSchema),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
  },
  '/api/v1/payment-receipts/{id}': {
    get: {
      operationId: 'getPaymentReceipt',
      tags: ['Recibos de pago'],
      summary: 'Obtener detalle completo de un recibo de pago por ID',
      security: secured,
      requestParams: { path: uuidPathParam },
      responses: {
        '200': jsonResponse('Detalle del recibo de pago', PaymentReceiptSchema),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
        '404': problemResponse('Recibo de pago no encontrado'),
      },
    },
  },
  '/api/v1/payment-receipts/{id}/pdf': {
    get: {
      operationId: 'downloadPaymentReceiptPdf',
      tags: ['Recibos de pago'],
      summary: 'Descargar o visualizar el ticket PDF 80mm de un recibo de pago',
      security: secured,
      requestParams: {
        path: uuidPathParam,
        query: z.object({
          download: z.enum(['0', '1']).optional(),
        }),
      },
      responses: {
        '200': {
          description: 'PDF del recibo de pago en formato 80mm',
          content: {
            'application/pdf': {
              schema: { type: 'string' as const, format: 'binary' as const },
            },
          },
        },
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
        '404': problemResponse('Recibo de pago no encontrado'),
      },
    },
  },
  '/api/v1/seller/today': {
    get: {
      operationId: 'getSellerToday',
      tags: ['Cobros'],
      summary: 'Resumen del día del vendedor autenticado: Hoy cobré y últimas ventas del día',
      security: secured,
      responses: {
        '200': jsonResponse('Resumen del día del vendedor', SellerTodayResponseSchema),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
  },
  '/api/v1/cash-sessions/current': {
    get: {
      operationId: 'getCurrentCashSession',
      tags: ['Caja'],
      summary: 'Obtiene la sesión de caja abierta actual con el desglose calculado en vivo',
      security: secured,
      requestParams: { query: CurrentCashSessionQuerySchema },
      responses: {
        '200': jsonResponse(
          'Sesión abierta actual o estado sin caja abierta',
          CurrentCashSessionResponseSchema,
        ),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
  },
  '/api/v1/cash-sessions': {
    get: {
      operationId: 'listCashSessions',
      tags: ['Caja'],
      summary: 'Lista el histórico de sesiones de caja paginado por cursor',
      security: secured,
      requestParams: { query: ListCashSessionsQuerySchema },
      responses: {
        '200': jsonResponse('Listado de sesiones de caja', ListCashSessionsResponseSchema),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
  },
  '/api/v1/cash-sessions/open': {
    post: {
      operationId: 'openCashSession',
      tags: ['Caja'],
      summary: 'Abre una sesión de caja única e idempotente para una cuenta de caja',
      security: secured,
      requestParams: { header: requiredIdempotencyHeader },
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: OpenCashSessionBodySchema,
          },
        },
      },
      responses: {
        '201': jsonResponse('Caja abierta correctamente', CashSessionSchema),
        '404': problemResponse('Caja no encontrada'),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/cash-sessions/{id}/close': {
    post: {
      operationId: 'closeCashSession',
      tags: ['Caja'],
      summary:
        'Cierra la caja de forma atómica con conteo por denominaciones y ajuste opcional aprobado',
      security: secured,
      requestParams: {
        path: uuidPathParam,
        header: requiredIdempotencyHeader,
      },
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: CloseCashSessionBodySchema,
          },
        },
      },
      responses: {
        '200': jsonResponse('Caja cerrada correctamente', CloseCashSessionResponseSchema),
        '404': problemResponse('Sesión de caja no encontrada'),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/obligations': {
    get: {
      operationId: 'listObligations',
      tags: ['Fiado y Cuotas'],
      summary: 'Listar cuotas Por cobrar o Por pagar con vencimiento dinámico y desglose de abonos',
      security: secured,
      requestParams: { query: ListObligationsQuerySchema },
      responses: {
        '200': jsonResponse(
          'Listado de cuotas pendientes o pagadas',
          ListObligationsResponseSchema,
        ),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
  },
  '/api/v1/obligations/{id}/payments': {
    post: {
      operationId: 'payObligation',
      tags: ['Fiado y Cuotas'],
      summary:
        'Registrar un cobro o pago parcial o dividido entre múltiples medios de pago para una cuota',
      security: secured,
      requestParams: {
        path: uuidPathParam,
        header: requiredIdempotencyHeader,
      },
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: PayObligationBodySchema,
          },
        },
      },
      responses: {
        '201': jsonResponse('Abono registrado correctamente', PayObligationResponseSchema),
        '404': problemResponse('Cuota no encontrada'),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/obligations/batch-payments': {
    post: {
      operationId: 'batchPayObligations',
      tags: ['Fiado y Cuotas'],
      summary:
        'Registrar un cobro o pago único distribuido entre múltiples comprobantes o cuotas de un mismo cliente o proveedor',
      security: secured,
      requestParams: { header: requiredIdempotencyHeader },
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: BatchPayObligationsBodySchema,
          },
        },
      },
      responses: {
        '201': jsonResponse(
          'Pago multi-comprobante registrado correctamente',
          BatchPayObligationsResponseSchema,
        ),
        '404': problemResponse('Cliente, proveedor o cuotas no encontradas'),
        ...commonErrorResponses,
      },
    },
  },
};
