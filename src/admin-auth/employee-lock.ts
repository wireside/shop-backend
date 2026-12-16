import { sql } from 'drizzle-orm';
import type { DatabaseTransaction } from '../database/database.module';

export async function lockEmployeeEmail(tx: DatabaseTransaction, email: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${email}, 0))`);
}
