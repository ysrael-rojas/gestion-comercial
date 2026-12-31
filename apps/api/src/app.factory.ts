import { buildOpenApiDocument } from '@gestion-comercial/contract';
import { RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { AppModule } from './app.module.js';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter.js';

const BLOCKED_AUTH_PATHS = new Set([
  '/api/auth/sign-up',
  '/api/auth/sign-up/email',
  '/api/auth/organization/create',
  '/api/auth/organization/update',
  '/api/auth/organization/delete',
  '/api/auth/organization/invite-member',
  '/api/auth/organization/remove-member',
  '/api/auth/organization/update-member-role',
  '/api/auth/organization/cancel-invitation',
  '/api/auth/organization/accept-invitation',
  '/api/auth/organization/reject-invitation',
  '/api/auth/organization/leave',
]);

function blockPublicAuthMutations(req: Request, res: Response, next: NextFunction): void {
  const normalizedPath = req.path.replace(/\/+$/, '');
  if (req.method !== 'GET' && req.method !== 'HEAD' && BLOCKED_AUTH_PATHS.has(normalizedPath)) {
    res.status(403).type('application/problem+json').json({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      detail: 'Esta operación de autenticación no está disponible públicamente.',
      instance: normalizedPath,
    });
    return;
  }
  next();
}

export async function createConfiguredApp() {
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    bufferLogs: false,
  });

  app.use(
    pinoHttp({
      level: process.env.NODE_ENV === 'test' ? 'silent' : (process.env.LOG_LEVEL ?? 'info'),
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        censor: '[REDACTED]',
      },
    }),
  );

  // Bloquea tráfico HTTP directo hacia sign-up público y mutaciones de organización
  // sin afectar llamadas server-side de UsersService (auth.api.signUpEmail).
  app.use(blockPublicAuthMutations);

  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'api/auth/*path', method: RequestMethod.ALL },
      { path: 'api/docs', method: RequestMethod.ALL },
    ],
  });

  app.useGlobalFilters(new ProblemDetailsFilter());

  if (process.env.NODE_ENV !== 'production') {
    const openApiDoc = buildOpenApiDocument();
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDoc));
  }

  return app;
}
