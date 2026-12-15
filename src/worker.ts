import 'reflect-metadata';
import { ConsoleLogger, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DatabaseModule } from './database/database.module';
import { Metrics, ObservabilityModule } from './observability/metrics';
import { PublicationWorker } from './releases/publication-worker';
import { ReleasesModule } from './releases/releases.module';

@Module({
  imports: [DatabaseModule, ObservabilityModule, ReleasesModule],
  providers: [PublicationWorker],
})
class WorkerModule {}

async function runWorker() {
  const worker = await NestFactory.createApplicationContext(WorkerModule, { logger: new ConsoleLogger({ json: true }) });
  try {
    await worker.get(Metrics).listen(Number(process.env.WORKER_METRICS_PORT ?? 9102));
    worker.enableShutdownHooks();
    worker.get(PublicationWorker).start();
    new Logger('Worker').log({ event: 'worker.started' });
  } catch (error) {
    await worker.close();
    throw error;
  }
}

void runWorker().catch((error: unknown) => {
  new Logger('Worker').error(error);
  process.exitCode = 1;
});
