import {
  AccountListResponseSchema,
  AccountWithBalanceSchema,
  CreateAccountBodySchema,
  CreateLedgerEntryBodySchema,
  LedgerEntrySchema,
  ListLedgerEntriesQuerySchema,
  ListLedgerEntriesResponseSchema,
  UpdateAccountBodySchema,
} from '../../accounts.js';
import {
  CounterpartySchema,
  CreateCounterpartyBodySchema,
  ListCounterpartiesQuerySchema,
  ListCounterpartiesResponseSchema,
  UpdateCounterpartyBodySchema,
} from '../../counterparties.js';
import {
  commonErrorResponses,
  jsonResponse,
  problemResponse,
  requiredIdempotencyHeader,
  secured,
  uuidPathParam,
} from '../helpers.js';

const AccountRef = AccountWithBalanceSchema.meta({ id: 'AccountWithBalance' });
const CounterpartyRef = CounterpartySchema.meta({ id: 'Counterparty' });

export const accountsAndCounterpartiesPaths = {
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
        '201': jsonResponse('Cuenta creada', AccountRef),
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
        '200': jsonResponse('Cuenta actualizada', AccountRef),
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
      requestParams: { header: requiredIdempotencyHeader },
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
        '200': jsonResponse('Listado de clientes y proveedores', ListCounterpartiesResponseSchema),
        '401': commonErrorResponses['401'],
        '403': commonErrorResponses['403'],
      },
    },
    post: {
      operationId: 'createCounterparty',
      tags: ['Clientes y proveedores'],
      summary: 'Registrar un cliente o proveedor con validación de RUC/DNI y unificación opcional',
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
        '201': jsonResponse('Registro creado o unificado', CounterpartyRef),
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
        '200': jsonResponse('Detalle del registro', CounterpartyRef),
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
        '200': jsonResponse('Registro actualizado', CounterpartyRef),
        '404': problemResponse('Registro no encontrado'),
        ...commonErrorResponses,
      },
    },
  },
};
