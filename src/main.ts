import { Logger } from '@nestjs/common';
import { createApp } from './app';
import { Metrics } from './observability/metrics';

async function bootstrap() {
  const port = Number(process.env.PORT ?? '3001');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const host = process.env.HOST ?? '127.0.0.1';
  const openApiEnabled =
    process.env.NODE_ENV !== 'production' && process.env.OPENAPI_ENABLED === 'true';
  const app = await createApp(openApiEnabled);

  try {
    await app.get(Metrics).listen(Number(process.env.API_METRICS_PORT ?? 9101));
    app.enableShutdownHooks();
    await app.listen(port, host);
  } catch (error) {
    await app.close();
    throw error;
  }
}

void bootstrap().catch((error: unknown) => {
  new Logger('Bootstrap').error(error);
  process.exitCode = 1;
});
