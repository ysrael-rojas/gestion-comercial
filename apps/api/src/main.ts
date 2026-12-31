import { Logger } from '@nestjs/common';
import { createConfiguredApp } from './app.factory.js';

async function bootstrap() {
  const app = await createConfiguredApp();
  app.enableShutdownHooks();
  const port = Number(process.env.API_PORT ?? 3001);
  await app.listen(port, '0.0.0.0');
  Logger.log(`API lista en http://localhost:${port}`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error('Failed to start API server:', err);
  process.exit(1);
});
