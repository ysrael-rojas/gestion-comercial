import { randomUUID } from 'node:crypto';
import { buildOpenApiDocument } from '@gestion-comercial/contract';
import { RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { AppModule } from './app.module.js';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter.js';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const MAX_RATE_LIMIT_ENTRIES = 10_000;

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

type RequestWithId = Request & { requestId?: string };

function resolveTrustProxy(): boolean | number | string {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) {
    return process.env.NODE_ENV === 'production' ? 1 : false;
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isInteger(parsed) && String(parsed) === raw && parsed >= 0) {
    return parsed;
  }
  return raw;
}

function shouldSkipRateLimit(): boolean {
  return process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMIT_IN_TEST !== 'true';
}

function attachRequestId(req: RequestWithId, res: Response, next: NextFunction): void {
  const incoming = req.header('x-request-id')?.trim();
  const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

function createAuthSignInRateLimiter() {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return function rateLimitAuthSignIn(req: Request, res: Response, next: NextFunction): void {
    if (shouldSkipRateLimit()) {
      next();
      return;
    }

    const normalizedPath = req.path.replace(/\/+$/, '');
    if (req.method !== 'POST' || !normalizedPath.startsWith('/api/auth/sign-in')) {
      next();
      return;
    }

    const ttlMs = Number(process.env.AUTH_RATE_LIMIT_TTL_MS ?? 60_000);
    const maxAttempts = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 20);
    const now = Date.now();

    if (buckets.size > MAX_RATE_LIMIT_ENTRIES) {
      for (const [key, entry] of buckets) {
        if (entry.resetAt <= now) {
          buckets.delete(key);
        }
      }
    }

    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + ttlMs });
      next();
      return;
    }

    current.count += 1;
    if (current.count > maxAttempts) {
      const retryAfterSeconds = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).type('application/problem+json').json({
        type: 'about:blank',
        title: 'Demasiadas solicitudes',
        status: 429,
        detail:
          'Has realizado demasiados intentos de inicio de sesión. Espera unos segundos y vuelve a intentarlo.',
        instance: normalizedPath,
      });
      return;
    }

    next();
  };
}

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
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    bufferLogs: false,
  });

  app.disable('x-powered-by');
  app.set('trust proxy', resolveTrustProxy());

  app.use(attachRequestId);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );

  app.use(
    pinoHttp({
      level: process.env.NODE_ENV === 'test' ? 'silent' : (process.env.LOG_LEVEL ?? 'info'),
      genReqId: (req) => (req as RequestWithId).requestId ?? randomUUID(),
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
        censor: '[REDACTED]',
      },
    }),
  );

  // Bloquea tráfico HTTP directo hacia sign-up público y mutaciones de organización
  // sin afectar llamadas server-side de UsersService (auth.api.signUpEmail).
  app.use(blockPublicAuthMutations);
  app.use(createAuthSignInRateLimiter());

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
