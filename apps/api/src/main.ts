import { buildOpenApiDocument } from '@gestion-comercial/contract';
import { RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { AppModule } from './app.module.js';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter.js';

export async function createConfiguredApp() {
  const app = await NestFactory.create(AppModule, {
    bodyParser: false,
    bufferLogs: false,
  });

  app.use(
    pinoHttp({
      level: process.env.NODE_ENV === 'test' ? 'silent' : (process.env.LOG_LEVEL ?? 'info'),
    }),
  );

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

async function bootstrap() {
  const app = await createConfiguredApp();
  const port = Number(process.env.API_PORT ?? 3001);
  await app.listen(port, '0.0.0.0');
}

const isEntrypoint = process.argv[1]?.endsWith('main.js') || process.argv[1]?.endsWith('main.ts');
if (isEntrypoint) {
  bootstrap().catch((err) => {
    console.error('Failed to start API server:', err);
    process.exit(1);
  });
}
