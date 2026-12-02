import { createDocument } from 'zod-openapi';
import { ProblemDetailsSchema } from './common.js';
import { HealthResponseSchema } from './health.js';
import { MeResponseSchema } from './me.js';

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
            '200': {
              description: 'Servicio operativo',
              content: {
                'application/json': {
                  schema: HealthResponseSchema,
                },
              },
            },
            '503': {
              description: 'Servicio no disponible',
              content: {
                'application/problem+json': {
                  schema: ProblemDetailsSchema,
                },
              },
            },
          },
        },
      },
      '/api/v1/me': {
        get: {
          operationId: 'getMe',
          tags: ['Identidad'],
          summary: 'Datos del usuario autenticado y su empresa activa',
          security: [{ cookieAuth: [] }, { bearerAuth: [] }],
          responses: {
            '200': {
              description: 'Perfil y empresa activa',
              content: {
                'application/json': {
                  schema: MeResponseSchema,
                },
              },
            },
            '401': {
              description: 'No autenticado',
              content: {
                'application/problem+json': {
                  schema: ProblemDetailsSchema,
                },
              },
            },
            '403': {
              description: 'Sin organización activa o acceso denegado',
              content: {
                'application/problem+json': {
                  schema: ProblemDetailsSchema,
                },
              },
            },
          },
        },
      },
    },
  }) as unknown as Record<string, unknown>;
}
