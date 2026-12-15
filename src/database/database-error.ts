import { DrizzleQueryError } from 'drizzle-orm';

export function postgresErrorCode(error: unknown) {
  const cause = error instanceof DrizzleQueryError ? error.cause : error;
  if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
    return cause.code;
  }
}
