import { Global, Injectable, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { postgresConfig } from './postgres-config';

@Injectable()
export class Database implements OnApplicationShutdown {
  readonly pool = new Pool({
    ...postgresConfig(),
    connectionTimeoutMillis: 1500,
    statement_timeout: 5000,
    idle_in_transaction_session_timeout: 5000,
    options: '-c timezone=UTC',
  });

  readonly db = drizzle({ client: this.pool });

  constructor() {
    const logger = new Logger(Database.name);
    this.pool.on('error', (error: NodeJS.ErrnoException) => {
      logger.error({ event: 'postgres.pool.error', code: error.code });
    });
  }

  async transaction<T>(work: (tx: DatabaseTransaction) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      return await drizzle({ client }).transaction(work);
    } finally {
      client.release();
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

export type DatabaseTransaction = Parameters<Parameters<Database['db']['transaction']>[0]>[0];

@Global()
@Module({ providers: [Database], exports: [Database] })
export class DatabaseModule {}
