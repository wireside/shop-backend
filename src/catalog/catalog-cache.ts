import { Injectable, Logger, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { createClient } from 'redis';
import { Database } from '../database/database.module';
import { catalogRevision } from '../database/schema';
import { Metrics } from '../observability/metrics';
import { redisOptions } from './redis-config';

@Injectable()
export class CatalogCache implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CatalogCache.name);
  private client?: ReturnType<typeof createClient>;
  private readonly namespace = process.env.CATALOG_CACHE_NAMESPACE ?? 'shtanishkin:local';
  private pendingReads = 0;
  private lastRedisError = 0;

  constructor(private readonly database: Database, private readonly metrics: Metrics) {}

  onModuleInit() {
    const options = redisOptions();
    if (!options) return;
    this.client = createClient({
      ...options,
      disableOfflineQueue: true,
      commandsQueueMaxLength: 1000,
      socket: { ...options.socket, connectTimeout: 1000 },
    });
    this.client.on('error', () => {
      if (Date.now() - this.lastRedisError < 60_000) return;
      this.lastRedisError = Date.now();
      this.logger.warn({ event: 'catalog.cache.unavailable' });
    });
    void this.client.connect().catch(() => undefined);
  }

  onModuleDestroy() {
    if (this.client?.isOpen) this.client.destroy();
  }

  async read<T>(key: string | null, load: () => Promise<T>): Promise<T> {
    if (!key || !this.client?.isReady) {
      this.metrics.cache.inc({ result: 'bypass' });
      return this.loadBounded(load);
    }

    const revision = await this.revision();
    const cacheKey = `${this.namespace}:catalog:v2:${revision}:${key}`;
    try {
      const cached = await this.client.withCommandOptions({ abortSignal: AbortSignal.timeout(100) }).get(cacheKey);
      if (cached !== null) {
        const result = JSON.parse(cached) as T;
        this.metrics.cache.inc({ result: 'hit' });
        return result;
      }
    } catch {
      this.metrics.cache.inc({ result: 'error' });
      return this.loadBounded(load);
    }

    this.metrics.cache.inc({ result: 'miss' });
    const result = await this.loadBounded(load);
    // A concurrent publication may have changed the catalog between the two reads.
    if (result !== null && this.client.isReady && await this.revision() === revision) {
      await this.client.withCommandOptions({ abortSignal: AbortSignal.timeout(100) })
        .set(cacheKey, JSON.stringify(result), { expiration: { type: 'EX', value: 300 } })
        .catch(() => this.metrics.cache.inc({ result: 'error' }));
    }
    return result;
  }

  private async revision() {
    const [row] = await this.database.db.select({ revision: catalogRevision.revision }).from(catalogRevision);
    return row.revision;
  }

  private async loadBounded<T>(load: () => Promise<T>) {
    if (this.pendingReads >= 8) throw new ServiceUnavailableException('Каталог временно занят');
    this.pendingReads += 1;
    try {
      return await load();
    } finally {
      this.pendingReads -= 1;
    }
  }
}
