import { sql } from 'drizzle-orm';
import type { PageQuery } from './pagination.dto';

// Count and records share a PostgreSQL snapshot, including WHERE and GROUP BY.
export const rowCount = sql<number>`count(*) over ()`.mapWith(Number);

export async function paginate<T extends { rowCount: number }>(
  { page, limit }: PageQuery,
  load: (take: number, offset: number) => Promise<T[]>,
) {
  const rows = await load(limit, (page - 1) * limit);
  // An out-of-range offset leaves no row carrying the window count.
  const first = rows[0] ?? (page > 1 ? (await load(1, 0))[0] : undefined);
  const total = first?.rowCount ?? 0;
  const totalPages = Math.ceil(total / limit);
  const items = rows.map(({ rowCount: _, ...item }) => item);
  return { items, page, limit, total, totalPages, hasMore: page < totalPages };
}
