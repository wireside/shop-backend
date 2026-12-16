import { eq, sql } from 'drizzle-orm';
import type { DatabaseTransaction } from '../database/database.module';
import { catalogRevision } from '../database/schema';

export async function advanceCatalogRevision(tx: DatabaseTransaction) {
  await tx.update(catalogRevision).set({ revision: sql`${catalogRevision.revision} + 1` })
    .where(eq(catalogRevision.singleton, true));
}
