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
} from '../../purchases.js';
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
} from '../../sales.js';
import {
  commonErrorResponses,
  jsonResponse,
  optionalIdempotencyHeader,
  problemResponse,
  requiredIdempotencyHeader,
  secured,
  uuidPathParam,
} from '../helpers.js';

const SaleRef = SaleSchema.meta({ id: 'Sale' });

export const documentsPaths = {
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
      summary: 'Registrar y confirmar una venta (numeración automática atómica o carga histórica)',
      security: secured,
      requestParams: { header: optionalIdempotencyHeader },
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
        '201': jsonResponse('Comprobante anulado de relleno creado', SaleRef),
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
        '200': jsonResponse('Venta anulada', SaleRef),
        '404': problemResponse('Venta no encontrada'),
        ...commonErrorResponses,
      },
    },
  },
  '/api/v1/purchases/form-context': {
    get: {
      operationId: 'getPurchaseFormContext',
      tags: ['Compras'],
      summary: 'Obtener tasa IGV vigente, umbrales y permisos para registrar compras',
      security: secured,
      responses: {
        '200': jsonResponse('Contexto del formulario de compra', PurchaseFormContextResponseSchema),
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
      requestParams: { header: optionalIdempotencyHeader },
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
        header: requiredIdempotencyHeader,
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
};
