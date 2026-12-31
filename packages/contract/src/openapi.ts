import { z } from 'zod';
import { createDocument } from 'zod-openapi';
import {
  AccountListResponseSchema,
  AccountWithBalanceSchema,
  CreateAccountBodySchema,
  CreateLedgerEntryBodySchema,
  LedgerEntrySchema,
  ListLedgerEntriesQuerySchema,
  ListLedgerEntriesResponseSchema,
  UpdateAccountBodySchema,
} from './accounts.js';
import {
  CashSessionSchema,
  CloseCashSessionBodySchema,
  CloseCashSessionResponseSchema,
  CurrentCashSessionQuerySchema,
  CurrentCashSessionResponseSchema,
  ListCashSessionsQuerySchema,
  ListCashSessionsResponseSchema,
  OpenCashSessionBodySchema,
} from './cash-sessions.js';
import { ProblemDetailsSchema } from './common.js';
import {
  CloseVoucherSeriesBodySchema,
  ConfigAuditLogItemSchema,
  CreateLegalThresholdBodySchema,
  CreateTaxRateBodySchema,
  CreateVoucherSeriesBodySchema,
  LegalThresholdListResponseSchema,
  LegalThresholdSchema,
  ListAuditLogQuerySchema,
  ListAuditLogResponseSchema,
  OrganizationConfigResponseSchema,
  RevertAuditLogBodySchema,
  TaxRateListResponseSchema,
  TaxRateSchema,
  UpdateOrganizationConfigBodySchema,
  UpdateVoucherSeriesBodySchema,
  VoucherSeriesListResponseSchema,
  VoucherSeriesSchema,
} from './config.js';
import {
  CounterpartySchema,
  CreateCounterpartyBodySchema,
  ListCounterpartiesQuerySchema,
  ListCounterpartiesResponseSchema,
  UpdateCounterpartyBodySchema,
} from './counterparties.js';
import {
  DashboardTodayResponseSchema,
  ListDashboardMovementsQuerySchema,
  ListDashboardMovementsResponseSchema,
} from './dashboard.js';
import { HealthResponseSchema } from './health.js';
import { MeResponseSchema } from './me.js';
import {
  BatchPayObligationsBodySchema,
  BatchPayObligationsResponseSchema,
  ListObligationsQuerySchema,
  ListObligationsResponseSchema,
  PayObligationBodySchema,
  PayObligationResponseSchema,
} from './obligations.js';
import {
  ListPaymentReceiptsQuerySchema,
  ListPaymentReceiptsResponseSchema,
  PaymentReceiptSchema,
} from './payment-receipts.js';
import {
  CreatePaymentBodySchema,
  CreatePaymentResponseSchema,
  ListPaymentsQuerySchema,
  ListPaymentsResponseSchema,
  PaymentMethodsConfigResponseSchema,
  ReversePaymentBodySchema,
  ReversePaymentResponseSchema,
  SellerTodayResponseSchema,
  UpdatePaymentMethodsConfigBodySchema,
} from './payments.js';
import {
  CheckPurchaseNumberQuerySchema,
  CheckPurchaseNumberResponseSchema,
  CreatePurchaseBodySchema,
  CreatePurchaseResponseSchema,
  ListPurchasesQuerySchema,
  ListPurchasesResponseSchema,
  PayPurchaseBodySchema,
  PayPurchaseResponseSchema,
  PurchaseDetailSchema,
  PurchaseFormContextResponseSchema,
  SupplierPurchaseSeriesQuerySchema,
  SupplierPurchaseSeriesResponseSchema,
  VoidPurchaseBodySchema,
  VoidPurchaseResponseSchema,
} from './purchases.js';
import {
  GetReportQuerySchema,
  ReportDataResponseSchema,
  ReportJobStatusResponseSchema,
  ReportTypeSchema,
  StartReportExportBodySchema,
  StartReportExportResponseSchema,
} from './reports.js';
import {
  CheckSaleNumberQuerySchema,
  CheckSaleNumberResponseSchema,
  CreateSaleBodySchema,
  CreateSaleResponseSchema,
  ListSalesQuerySchema,
  ListSalesResponseSchema,
  SaleDetailSchema,
  SaleFormContextResponseSchema,
  SaleSchema,
  VoidGapSaleBodySchema,
  VoidSaleBodySchema,
} from './sales.js';
import { CompleteSetupResponseSchema, SetupStatusResponseSchema } from './setup.js';
import {
  CreateOrganizationUserBodySchema,
  ListOrganizationUsersResponseSchema,
  OrganizationUserSchema,
  UpdateOrganizationUserBodySchema,
} from './users.js';

const problemResponse = (description: string) => ({
  description,
  content: {
    'application/problem+json': {
      schema: ProblemDetailsSchema,
    },
  },
});

const jsonResponse = (description: string, schema: z.ZodType) => ({
  description,
  content: {
    'application/json': {
      schema,
    },
  },
});

const secured: Array<Record<string, string[]>> = [{ cookieAuth: [] }, { bearerAuth: [] }];

const commonErrorResponses = {
  '400': problemResponse('Solicitud inválida o validación fallida'),
  '401': problemResponse('No autenticado'),
  '403': problemResponse('Sin organización activa o permiso denegado'),
  '409': problemResponse('Conflicto con el estado actual'),
};

const uuidPathParam = z.object({
  id: z.string().uuid(),
});

const reportTypePathParam = z.object({
  reportType: ReportTypeSchema,
});

const jobIdPathParam = z.object({
  jobId: z.string().uuid(),
});

export function buildOpenApiDocument(): Record<string, unknown> {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'Gestión Comercial API',
      version: '0.1.0',
      description: 'API REST para gestión comercial y pagos MYPE (Perú).',
    },
    servers: [
      {
        url: '/',
        description: 'Origen actual',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
        },
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'better-auth.session_token',
        },
      },
    },
    paths: {
      '/api/v1/health': {
        get: {
          operationId: 'getHealth',
          tags: ['Sistema'],
          summary: 'Estado de salud del API y base de datos',
          responses: {
            '200': jsonResponse('Servicio operativo', HealthResponseSchema),
            '503': problemResponse('Servicio no disponible'),
          },
        },
      },
      '/api/v1/me': {
        get: {
          operationId: 'getMe',
          tags: ['Identidad'],
          summary: 'Datos del usuario autenticado y su empresa activa',
          security: secured,
          responses: {
            '200': jsonResponse('Perfil y empresa activa', MeResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
      },
      '/api/v1/config/organization': {
        get: {
          operationId: 'getOrganizationConfig',
          tags: ['Configuración'],
          summary: 'Obtener datos fiscales y generales de la empresa activa',
          security: secured,
          responses: {
            '200': jsonResponse('Datos de la empresa', OrganizationConfigResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        patch: {
          operationId: 'updateOrganizationConfig',
          tags: ['Configuración'],
          summary: 'Actualizar datos fiscales y generales de la empresa activa',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: UpdateOrganizationConfigBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse(
              'Datos actualizados de la empresa',
              OrganizationConfigResponseSchema,
            ),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/voucher-series': {
        get: {
          operationId: 'listVoucherSeries',
          tags: ['Configuración'],
          summary: 'Listar series y numeración de comprobantes de la empresa',
          security: secured,
          responses: {
            '200': jsonResponse('Listado de series', VoucherSeriesListResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createVoucherSeries',
          tags: ['Configuración'],
          summary: 'Crear una nueva serie de comprobantes',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateVoucherSeriesBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Serie creada', VoucherSeriesSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/voucher-series/{id}': {
        patch: {
          operationId: 'updateVoucherSeries',
          tags: ['Configuración'],
          summary: 'Actualizar modo, serie predeterminada o último número usado',
          security: secured,
          requestParams: { path: uuidPathParam },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: UpdateVoucherSeriesBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Serie actualizada', VoucherSeriesSchema),
            '404': problemResponse('Serie no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/voucher-series/{id}/close': {
        post: {
          operationId: 'closeVoucherSeries',
          tags: ['Configuración'],
          summary: 'Cerrar una serie de comprobantes con fecha de término y motivo',
          security: secured,
          requestParams: { path: uuidPathParam },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CloseVoucherSeriesBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Serie cerrada', VoucherSeriesSchema),
            '404': problemResponse('Serie no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/tax-rates': {
        get: {
          operationId: 'listTaxRates',
          tags: ['Configuración'],
          summary: 'Listar tasas de impuestos vigentes e históricas',
          security: secured,
          responses: {
            '200': jsonResponse('Listado de tasas', TaxRateListResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createTaxRate',
          tags: ['Configuración'],
          summary: 'Registrar nueva tasa de impuesto con fecha de vigencia',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateTaxRateBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Tasa creada', TaxRateSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/legal-thresholds': {
        get: {
          operationId: 'listLegalThresholds',
          tags: ['Configuración'],
          summary: 'Listar topes legales vigentes e históricos (bancarización y boletas)',
          security: secured,
          responses: {
            '200': jsonResponse('Listado de topes legales', LegalThresholdListResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createLegalThreshold',
          tags: ['Configuración'],
          summary: 'Registrar nuevo tope legal con fecha de vigencia',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateLegalThresholdBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Tope legal creado', LegalThresholdSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/audit-log': {
        get: {
          operationId: 'listConfigAuditLog',
          tags: ['Configuración'],
          summary: 'Listar cambios recientes de configuración de la empresa',
          security: secured,
          requestParams: { query: ListAuditLogQuerySchema },
          responses: {
            '200': jsonResponse('Historial de cambios recientes', ListAuditLogResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
      },
      '/api/v1/config/audit-log/{id}/revert': {
        post: {
          operationId: 'revertConfigAuditLog',
          tags: ['Configuración'],
          summary: 'Deshacer un cambio de configuración registrando una nueva entrada de reversión',
          security: secured,
          requestParams: { path: uuidPathParam },
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: RevertAuditLogBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Cambio revertido', ConfigAuditLogItemSchema),
            '404': problemResponse('Registro de auditoría no encontrado'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/accounts': {
        get: {
          operationId: 'listAccounts',
          tags: ['Cuentas y movimientos'],
          summary: 'Listar cajas, cuentas bancarias, billeteras y tarjetas con su saldo derivado',
          security: secured,
          responses: {
            '200': jsonResponse('Listado de cuentas y saldos', AccountListResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createAccount',
          tags: ['Cuentas y movimientos'],
          summary: 'Crear una nueva caja, cuenta bancaria, billetera o tarjeta',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateAccountBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Cuenta creada', AccountWithBalanceSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/accounts/{id}': {
        patch: {
          operationId: 'updateAccount',
          tags: ['Cuentas y movimientos'],
          summary: 'Actualizar nombre, datos bancarios, CCI o estado activo de una cuenta',
          security: secured,
          requestParams: { path: uuidPathParam },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: UpdateAccountBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Cuenta actualizada', AccountWithBalanceSchema),
            '404': problemResponse('Cuenta no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/ledger/entries': {
        get: {
          operationId: 'listLedgerEntries',
          tags: ['Cuentas y movimientos'],
          summary: 'Listar movimientos con filtro por cuenta y rango de fechas',
          security: secured,
          requestParams: { query: ListLedgerEntriesQuerySchema },
          responses: {
            '200': jsonResponse('Listado de movimientos', ListLedgerEntriesResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createLedgerEntry',
          tags: ['Cuentas y movimientos'],
          summary: 'Registrar un ingreso o egreso manual en una cuenta (idempotente)',
          security: secured,
          requestParams: {
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
          },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateLedgerEntryBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Movimiento registrado', LedgerEntrySchema),
            '404': problemResponse('Cuenta no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/counterparties': {
        get: {
          operationId: 'listCounterparties',
          tags: ['Clientes y proveedores'],
          summary: 'Listar y buscar clientes o proveedores con paginación por cursor',
          security: secured,
          requestParams: { query: ListCounterpartiesQuerySchema },
          responses: {
            '200': jsonResponse(
              'Listado de clientes y proveedores',
              ListCounterpartiesResponseSchema,
            ),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createCounterparty',
          tags: ['Clientes y proveedores'],
          summary:
            'Registrar un cliente o proveedor con validación de RUC/DNI y unificación opcional',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateCounterpartyBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Registro creado o unificado', CounterpartySchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/counterparties/{id}': {
        get: {
          operationId: 'getCounterparty',
          tags: ['Clientes y proveedores'],
          summary: 'Obtener el detalle de un cliente o proveedor',
          security: secured,
          requestParams: { path: uuidPathParam },
          responses: {
            '200': jsonResponse('Detalle del registro', CounterpartySchema),
            '404': problemResponse('Registro no encontrado'),
            ...commonErrorResponses,
          },
        },
        patch: {
          operationId: 'updateCounterparty',
          tags: ['Clientes y proveedores'],
          summary: 'Actualizar datos, roles o estado activo de un cliente o proveedor',
          security: secured,
          requestParams: { path: uuidPathParam },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: UpdateCounterpartyBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Registro actualizado', CounterpartySchema),
            '404': problemResponse('Registro no encontrado'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/sales/form-context': {
        get: {
          operationId: 'getSaleFormContext',
          tags: ['Ventas'],
          summary: 'Obtener series disponibles, tasa IGV vigente y permisos para registrar ventas',
          security: secured,
          responses: {
            '200': jsonResponse('Contexto del formulario de venta', SaleFormContextResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
      },
      '/api/v1/sales/check-number': {
        get: {
          operationId: 'checkSaleNumber',
          tags: ['Ventas'],
          summary:
            'Pre-validar número manual o histórico detectando duplicado, huecos, serie cerrada o fuera de rango',
          security: secured,
          requestParams: { query: CheckSaleNumberQuerySchema },
          responses: {
            '200': jsonResponse('Resultado de validación de número', CheckSaleNumberResponseSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/sales': {
        get: {
          operationId: 'listSales',
          tags: ['Ventas'],
          summary: 'Listar ventas paginadas por cursor con filtros de fecha, estado y búsqueda',
          security: secured,
          requestParams: { query: ListSalesQuerySchema },
          responses: {
            '200': jsonResponse('Listado de ventas', ListSalesResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createSale',
          tags: ['Ventas'],
          summary:
            'Registrar y confirmar una venta (numeración automática atómica o carga histórica)',
          security: secured,
          requestParams: {
            header: z.object({
              'idempotency-key': z.string().min(1).max(128).optional(),
            }),
          },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateSaleBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Venta registrada', CreateSaleResponseSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/sales/void-gap': {
        post: {
          operationId: 'voidGapSale',
          tags: ['Ventas'],
          summary: 'Crear un comprobante anulado de relleno en cero para ocupar un hueco histórico',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: VoidGapSaleBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Comprobante anulado de relleno creado', SaleSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/sales/{id}': {
        get: {
          operationId: 'getSale',
          tags: ['Ventas'],
          summary: 'Obtener el detalle de un comprobante de venta y su cronograma de cuotas',
          security: secured,
          requestParams: { path: uuidPathParam },
          responses: {
            '200': jsonResponse('Detalle de venta', SaleDetailSchema),
            '404': problemResponse('Venta no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/sales/{id}/void': {
        post: {
          operationId: 'voidSale',
          tags: ['Ventas'],
          summary: 'Anular un comprobante de venta cambiando su estado a voided',
          security: secured,
          requestParams: { path: uuidPathParam },
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: VoidSaleBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Venta anulada', SaleSchema),
            '404': problemResponse('Venta no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/payment-methods': {
        get: {
          operationId: 'getPaymentMethodsConfig',
          tags: ['Configuración'],
          summary:
            'Listar formas de pago configuradas por orden visual, requisitos y topes legales vigentes',
          security: secured,
          responses: {
            '200': jsonResponse(
              'Formas de pago configuradas y topes legales',
              PaymentMethodsConfigResponseSchema,
            ),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        put: {
          operationId: 'updatePaymentMethodsConfig',
          tags: ['Configuración'],
          summary:
            'Actualizar activación, orden, exigencia de número de operación y etiqueta visual de formas de pago',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: UpdatePaymentMethodsConfigBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse(
              'Configuración de formas de pago actualizada',
              PaymentMethodsConfigResponseSchema,
            ),
            ...commonErrorResponses,
          },
        },
      },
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
          requestParams: {
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
          },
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
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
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
                  schema: { type: 'string', format: 'binary' },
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
          requestParams: {
            query: CurrentCashSessionQuerySchema,
          },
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
          requestParams: {
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
          },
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
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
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
      '/api/v1/purchases/form-context': {
        get: {
          operationId: 'getPurchaseFormContext',
          tags: ['Compras'],
          summary: 'Obtener tasa IGV vigente, fecha del negocio y permisos para registrar compras',
          security: secured,
          responses: {
            '200': jsonResponse(
              'Contexto del formulario de compra',
              PurchaseFormContextResponseSchema,
            ),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
      },
      '/api/v1/purchases/check-number': {
        get: {
          operationId: 'checkPurchaseNumber',
          tags: ['Compras'],
          summary:
            'Pre-validar serie y número de compra por proveedor detectando duplicados o saltos en la secuencia',
          security: secured,
          requestParams: { query: CheckPurchaseNumberQuerySchema },
          responses: {
            '200': jsonResponse(
              'Resultado de pre-validación de comprobante de compra',
              CheckPurchaseNumberResponseSchema,
            ),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/suppliers/{id}/purchase-series': {
        get: {
          operationId: 'listSupplierPurchaseSeries',
          tags: ['Compras'],
          summary: 'Listar series ya registradas anteriormente para un proveedor (autocompletado)',
          security: secured,
          requestParams: {
            path: uuidPathParam,
            query: SupplierPurchaseSeriesQuerySchema,
          },
          responses: {
            '200': jsonResponse(
              'Series usadas previamente por este proveedor',
              SupplierPurchaseSeriesResponseSchema,
            ),
            '404': problemResponse('Proveedor no encontrado'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/purchases': {
        get: {
          operationId: 'listPurchases',
          tags: ['Compras'],
          summary: 'Listar compras paginadas por cursor con filtros de fecha, proveedor y estado',
          security: secured,
          requestParams: { query: ListPurchasesQuerySchema },
          responses: {
            '200': jsonResponse('Listado de compras', ListPurchasesResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createPurchase',
          tags: ['Compras'],
          summary:
            'Registrar una compra de proveedor al contado o crédito (validando unicidad por proveedor e IGV)',
          security: secured,
          requestParams: {
            header: z.object({
              'idempotency-key': z.string().min(1).max(128).optional(),
            }),
          },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreatePurchaseBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Compra registrada', CreatePurchaseResponseSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/purchases/{id}': {
        get: {
          operationId: 'getPurchase',
          tags: ['Compras'],
          summary: 'Obtener el detalle de una compra y su estado de pago',
          security: secured,
          requestParams: { path: uuidPathParam },
          responses: {
            '200': jsonResponse('Detalle de compra', PurchaseDetailSchema),
            '404': problemResponse('Compra no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/purchases/{id}/pay': {
        post: {
          operationId: 'payPurchase',
          tags: ['Compras'],
          summary: 'Registrar un pago de salida idempotente para una compra',
          security: secured,
          requestParams: {
            path: uuidPathParam,
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
          },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: PayPurchaseBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Pago de compra registrado', PayPurchaseResponseSchema),
            '404': problemResponse('Compra no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/purchases/{id}/void': {
        post: {
          operationId: 'voidPurchase',
          tags: ['Compras'],
          summary: 'Anular una compra y revertir sus pagos activos en el historial de movimientos',
          security: secured,
          requestParams: { path: uuidPathParam },
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: VoidPurchaseBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Compra anulada', VoidPurchaseResponseSchema),
            '404': problemResponse('Compra no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/dashboard/today': {
        get: {
          operationId: 'getDashboardToday',
          tags: ['Resumen'],
          summary: 'Obtener las 5 tarjetas accionables del Resumen del día con hora de corte',
          security: secured,
          responses: {
            '200': jsonResponse('Resumen del día', DashboardTodayResponseSchema),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
      },
      '/api/v1/dashboard/movements': {
        get: {
          operationId: 'listDashboardMovements',
          tags: ['Resumen'],
          summary: 'Listar el feed plano de movimientos recientes en lenguaje humano',
          security: secured,
          requestParams: { query: ListDashboardMovementsQuerySchema },
          responses: {
            '200': jsonResponse(
              'Movimientos recientes del Resumen del día',
              ListDashboardMovementsResponseSchema,
            ),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
      },
      '/api/v1/obligations': {
        get: {
          operationId: 'listObligations',
          tags: ['Fiado y Cuotas'],
          summary:
            'Listar cuotas Por cobrar o Por pagar con vencimiento dinámico y desglose de abonos',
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
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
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
          requestParams: {
            header: z.object({
              'idempotency-key': z.string().trim().min(1),
            }),
          },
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
      '/api/v1/reports/{reportType}': {
        get: {
          operationId: 'getReport',
          tags: ['Reportes'],
          summary:
            'Obtener datos estructurados de uno de los 9 reportes fijos para un rango de fechas',
          security: secured,
          requestParams: {
            path: reportTypePathParam,
            query: GetReportQuerySchema,
          },
          responses: {
            '200': jsonResponse('Datos estructurados del reporte', ReportDataResponseSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/reports/{reportType}/export': {
        post: {
          operationId: 'startReportExport',
          tags: ['Reportes'],
          summary: 'Encolar exportación asíncrona de un reporte en PDF o Excel mediante pg-boss',
          security: secured,
          requestParams: {
            path: reportTypePathParam,
          },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: StartReportExportBodySchema,
              },
            },
          },
          responses: {
            '202': jsonResponse('Exportación encolada', StartReportExportResponseSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/reports/jobs/{jobId}': {
        get: {
          operationId: 'getReportJobStatus',
          tags: ['Reportes'],
          summary: 'Consultar el estado de un job de exportación de reporte validando organización',
          security: secured,
          requestParams: {
            path: jobIdPathParam,
          },
          responses: {
            '200': jsonResponse('Estado del job de exportación', ReportJobStatusResponseSchema),
            '404': problemResponse('Exportación no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/reports/jobs/{jobId}/download': {
        get: {
          operationId: 'downloadReportJob',
          tags: ['Reportes'],
          summary: 'Descargar el archivo PDF o Excel generado por un job de exportación',
          security: secured,
          requestParams: {
            path: jobIdPathParam,
          },
          responses: {
            '200': {
              description: 'Archivo PDF o Excel generado',
              content: {
                'application/pdf': {
                  schema: { type: 'string', format: 'binary' },
                },
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
                  schema: { type: 'string', format: 'binary' },
                },
              },
            },
            '404': problemResponse('Exportación no encontrada'),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/setup/status': {
        get: {
          operationId: 'getSetupStatus',
          tags: ['Configuración'],
          summary: 'Obtener el estado de los 5 pasos del asistente de primera vez',
          security: secured,
          responses: {
            '200': jsonResponse(
              'Estado actual del asistente de primera vez',
              SetupStatusResponseSchema,
            ),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
      },
      '/api/v1/setup/complete': {
        post: {
          operationId: 'completeSetup',
          tags: ['Configuración'],
          summary:
            'Validar requisitos mínimos y marcar la empresa como configurada (is_setup_complete = true)',
          security: secured,
          responses: {
            '200': jsonResponse('Configuración inicial completada', CompleteSetupResponseSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/users': {
        get: {
          operationId: 'listOrganizationUsers',
          tags: ['Configuración'],
          summary: 'Listar los usuarios y perfiles asignados en la empresa activa',
          security: secured,
          responses: {
            '200': jsonResponse(
              'Listado de usuarios y perfiles',
              ListOrganizationUsersResponseSchema,
            ),
            '401': commonErrorResponses['401'],
            '403': commonErrorResponses['403'],
          },
        },
        post: {
          operationId: 'createOrganizationUser',
          tags: ['Configuración'],
          summary: 'Crear un usuario y asignarlo a la empresa con uno de los 4 perfiles fijos',
          security: secured,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: CreateOrganizationUserBodySchema,
              },
            },
          },
          responses: {
            '201': jsonResponse('Usuario creado en la empresa', OrganizationUserSchema),
            ...commonErrorResponses,
          },
        },
      },
      '/api/v1/config/users/{id}': {
        patch: {
          operationId: 'updateOrganizationUser',
          tags: ['Configuración'],
          summary: 'Cambiar el perfil o activar/desactivar el acceso de un miembro de la empresa',
          security: secured,
          requestParams: {
            path: uuidPathParam,
          },
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: UpdateOrganizationUserBodySchema,
              },
            },
          },
          responses: {
            '200': jsonResponse('Usuario actualizado correctamente', OrganizationUserSchema),
            '404': problemResponse('Usuario no encontrado en la empresa'),
            ...commonErrorResponses,
          },
        },
      },
    },
  }) as unknown as Record<string, unknown>;
}
