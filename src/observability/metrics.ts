import { createServer, type Server } from 'node:http';
import { Global, Injectable, Logger, Module, OnModuleDestroy } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { and, isNull, lte, sql } from 'drizzle-orm';
import { Database } from '../database/database.module';
import { releasePublicationOutbox } from '../database/schema';

@Injectable()
export class Metrics implements OnModuleDestroy {
  private readonly logger = new Logger(Metrics.name);
  private readonly registry = new Registry();
  private server?: Server;

  readonly http = new Histogram({
    name: 'shop_http_request_duration_seconds',
    help: 'HTTP request duration',
    labelNames: ['method', 'route', 'status'] as const,
    buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 3, 6],
    registers: [this.registry],
  });

  readonly cache = new Counter({
    name: 'shop_catalog_cache_total',
    help: 'Catalog cache lookups',
    labelNames: ['result'] as const,
    registers: [this.registry],
  });

  readonly publication = new Counter({
    name: 'shop_release_worker_total',
    help: 'Release worker publications and failed polling runs',
    labelNames: ['result'] as const,
    registers: [this.registry],
  });

  constructor(private readonly database: Database) {
    collectDefaultMetrics({ register: this.registry });
    const { db, pool } = database;
    new Gauge({
      name: 'shop_postgres_pool_connections',
      help: 'PostgreSQL pool connections and waiters',
      labelNames: ['state'] as const,
      registers: [this.registry],
      collect() {
        this.set({ state: 'active' }, pool.totalCount - pool.idleCount);
        this.set({ state: 'idle' }, pool.idleCount);
        this.set({ state: 'waiting' }, pool.waitingCount);
      },
    });
    new Gauge({
      name: 'shop_release_oldest_due_seconds',
      help: 'Time since the oldest pending release became due',
      registers: [this.registry],
      async collect() {
        try {
          const [row] = await db.select({
            age: sql<number>`GREATEST(0, EXTRACT(EPOCH FROM now() - min(${releasePublicationOutbox.runAt})))::float8`,
          }).from(releasePublicationOutbox)
            .where(and(isNull(releasePublicationOutbox.processedAt), lte(releasePublicationOutbox.runAt, sql`now()`)));
          this.set(row.age);
        } catch {
          this.set(NaN);
        }
      },
    });
  }

  async listen(port: number) {
    if (!port) return;
    const host = process.env.METRICS_HOST ?? '127.0.0.1';
    const server = createServer(async (request, response) => {
      if (request.method !== 'GET' || request.url !== '/metrics') {
        response.writeHead(404).end();
        return;
      }
      try {
        const metrics = await this.registry.metrics();
        response.writeHead(200, { 'Content-Type': this.registry.contentType }).end(metrics);
      } catch {
        response.writeHead(503).end();
      }
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    this.server = server;
    this.logger.log({ event: 'metrics.started', host, port });
  }

  async onModuleDestroy() {
    if (!this.server) return;
    const server = this.server;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

@Global()
@Module({ providers: [Metrics], exports: [Metrics] })
export class ObservabilityModule {}
