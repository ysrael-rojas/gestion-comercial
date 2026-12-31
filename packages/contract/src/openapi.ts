import { createDocument } from 'zod-openapi';
import { accountsAndCounterpartiesPaths } from './openapi/paths/accounts-counterparties.js';
import { analyticsPaths } from './openapi/paths/analytics.js';
import { configPaths } from './openapi/paths/config.js';
import { documentsPaths } from './openapi/paths/documents.js';
import { systemPaths } from './openapi/paths/system.js';
import { treasuryPaths } from './openapi/paths/treasury.js';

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
      ...systemPaths,
      ...configPaths,
      ...accountsAndCounterpartiesPaths,
      ...documentsPaths,
      ...treasuryPaths,
      ...analyticsPaths,
    },
  }) as unknown as Record<string, unknown>;
}
