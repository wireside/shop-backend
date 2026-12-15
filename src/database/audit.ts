import type { DatabaseTransaction } from './database.module';
import { adminAudit } from './schema';

export interface Actor {
  employeeId: string;
  requestId: string;
}

export async function audit(
  tx: DatabaseTransaction,
  actor: Actor,
  event: string,
  entityId: string,
  details: Record<string, unknown> = {},
) {
  await tx.insert(adminAudit).values({ ...actor, event, entityId, details });
}
