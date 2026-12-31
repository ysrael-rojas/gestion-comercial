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
} from '../../config.js';
import {
  PaymentMethodsConfigResponseSchema,
  UpdatePaymentMethodsConfigBodySchema,
} from '../../payments.js';
import {
  CreateOrganizationUserBodySchema,
  ListOrganizationUsersResponseSchema,
  OrganizationUserSchema,
  UpdateOrganizationUserBodySchema,
} from '../../users.js';
import {
  commonErrorResponses,
  jsonResponse,
  problemResponse,
  secured,
  uuidPathParam,
} from '../helpers.js';

const OrgConfigRef = OrganizationConfigResponseSchema.meta({ id: 'OrganizationConfig' });
const VoucherSeriesRef = VoucherSeriesSchema.meta({ id: 'VoucherSeries' });
const TaxRateRef = TaxRateSchema.meta({ id: 'TaxRate' });
const LegalThresholdRef = LegalThresholdSchema.meta({ id: 'LegalThreshold' });
const OrgUserRef = OrganizationUserSchema.meta({ id: 'OrganizationUser' });

export const configPaths = {
  '/api/v1/config/organization': {
    get: {
      operationId: 'getOrganizationConfig',
      tags: ['Configuración'],
      summary: 'Obtener datos fiscales y generales de la empresa activa',
      security: secured,
      responses: {
        '200': jsonResponse('Datos de la empresa', OrgConfigRef),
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
        '200': jsonResponse('Datos actualizados de la empresa', OrgConfigRef),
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
        '201': jsonResponse('Serie creada', VoucherSeriesRef),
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
        '200': jsonResponse('Serie actualizada', VoucherSeriesRef),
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
        '200': jsonResponse('Serie cerrada', VoucherSeriesRef),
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
        '201': jsonResponse('Tasa creada', TaxRateRef),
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
        '201': jsonResponse('Tope legal creado', LegalThresholdRef),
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
  '/api/v1/config/users': {
    get: {
      operationId: 'listOrganizationUsers',
      tags: ['Configuración'],
      summary: 'Listar los usuarios y perfiles asignados en la empresa activa',
      security: secured,
      responses: {
        '200': jsonResponse('Listado de usuarios y perfiles', ListOrganizationUsersResponseSchema),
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
        '201': jsonResponse('Usuario creado en la empresa', OrgUserRef),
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
        '200': jsonResponse('Usuario actualizado correctamente', OrgUserRef),
        '404': problemResponse('Usuario no encontrado en la empresa'),
        ...commonErrorResponses,
      },
    },
  },
};
