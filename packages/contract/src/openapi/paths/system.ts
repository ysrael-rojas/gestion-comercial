import {
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  HealthResponseSchema,
} from '../../health.js';
import { MeResponseSchema } from '../../me.js';
import { CompleteSetupResponseSchema, SetupStatusResponseSchema } from '../../setup.js';
import { commonErrorResponses, jsonResponse, problemResponse, secured } from '../helpers.js';

export const systemPaths = {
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
  '/api/v1/health/live': {
    get: {
      operationId: 'getHealthLive',
      tags: ['Sistema'],
      summary: 'Probe de liveness del proceso API',
      responses: {
        '200': jsonResponse('Proceso activo', HealthLiveResponseSchema),
      },
    },
  },
  '/api/v1/health/ready': {
    get: {
      operationId: 'getHealthReady',
      tags: ['Sistema'],
      summary: 'Probe de readiness del API (base de datos y cola de trabajos)',
      responses: {
        '200': jsonResponse('Servicio listo para recibir tráfico', HealthReadyResponseSchema),
        '503': problemResponse('Servicio aún no listo'),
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
};
