import type { ClientConfig } from 'pg';

export function postgresConfig(): ClientConfig {
  const {
    NODE_ENV,
    POSTGRES_USER,
    POSTGRES_PASSWORD,
    POSTGRES_DB,
    POSTGRES_HOST,
    POSTGRES_PORT,
  } = process.env;

  const port = Number(POSTGRES_PORT ?? '5433');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('POSTGRES_PORT must be an integer between 1 and 65535');
  }
  if (NODE_ENV === 'production' && (!POSTGRES_USER || !POSTGRES_PASSWORD || !POSTGRES_DB || !POSTGRES_HOST || !POSTGRES_PORT)) {
    throw new Error('POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB, POSTGRES_HOST and POSTGRES_PORT are required');
  }

  return {
    user: POSTGRES_USER ?? 'shop',
    password: POSTGRES_PASSWORD,
    database: POSTGRES_DB ?? 'shop',
    host: POSTGRES_HOST ?? '127.0.0.1',
    port,
  };
}
