import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { lt, sql } from 'drizzle-orm';
import { postgresErrorCode } from '../database/database-error';
import { Database } from '../database/database.module';
import { adminLoginLimits, adminSessions } from '../database/schema';
import { Metrics } from '../observability/metrics';
import { ReleasesService } from './releases.service';

@Injectable()
export class PublicationWorker implements OnModuleDestroy {
  private readonly logger = new Logger(PublicationWorker.name);
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopped = false;
  private cleanupAt = 0;

  constructor(
    private readonly releases: ReleasesService,
    private readonly database: Database,
    private readonly metrics: Metrics,
  ) {}

  start() {
    this.poll();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private poll() {
    this.running = this.processBatch().finally(() => {
      if (!this.stopped) this.timer = setTimeout(() => this.poll(), 1000);
    });
  }

  private async processBatch() {
    try {
      for (let count = 0; count < 20 && !this.stopped; count += 1) {
        const published = await this.releases.publishNextDue();
        if (!published) break;
        this.metrics.publication.inc({ result: 'published' });
        this.logger.log({ event: 'release.published', ...published });
      }
      if (!this.stopped && Date.now() >= this.cleanupAt) {
        await this.database.db.delete(adminSessions).where(lt(adminSessions.expire, sql`now() AT TIME ZONE 'UTC'`));
        await this.database.db.delete(adminLoginLimits).where(lt(adminLoginLimits.expiresAt, sql`now()`));
        this.cleanupAt = Date.now() + 3_600_000;
      }
    } catch (error) {
      this.metrics.publication.inc({ result: 'error' });
      this.logger.error({ event: 'release.worker.error', code: postgresErrorCode(error) });
    }
  }
}
