import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, exists, inArray, isNull, lte, notExists, or, sql } from 'drizzle-orm';
import { advanceCatalogRevision } from '../catalog/catalog-revision';
import { PageQuery } from '../pagination/pagination.dto';
import { paginate, rowCount } from '../pagination/paginate';
import { productFields, publicVariants } from '../catalog/product-projection';
import { audit, type Actor } from '../database/audit';
import { Database, type DatabaseTransaction } from '../database/database.module';
import { products, productVariants, releaseProducts, releasePublicationOutbox, releases } from '../database/schema';
import { ReleaseInput, ReleasePreview } from './releases.dto';

const releaseFields = {
  id: releases.id,
  title: releases.title,
  status: releases.status,
  scheduledAt: releases.scheduledAt,
  publishedAt: releases.publishedAt,
};

@Injectable()
export class ReleasesService {
  constructor(private readonly database: Database) {}

  async list({ page, limit }: PageQuery) {
    return paginate({ page, limit }, (take, offset) => this.database.db.select({
      ...releaseFields, rowCount,
      productCount: sql<number>`count(${products.id})::int`,
    }).from(releases)
      .leftJoin(releaseProducts, eq(releaseProducts.releaseId, releases.id))
      .leftJoin(products, and(eq(products.id, releaseProducts.productId), eq(products.archived, false)))
      .groupBy(releases.id)
      .orderBy(desc(releases.createdAt), releases.id)
      .limit(take).offset(offset));
  }

  preview(id: string) {
    return this.readPreview(this.database.db, id);
  }

  async save(input: ReleaseInput, actor: Actor, id?: string) {
    return this.database.transaction(async (tx) => {
      const release = id
        ? await this.lockRelease(tx, id)
        : (await tx.insert(releases).values({ title: input.title })
            .returning({ id: releases.id, status: releases.status }))[0];
      if (release.status !== 'draft') throw new ConflictException('Изменять состав можно в черновике');

      const currentMembership = tx.select({ productId: releaseProducts.productId })
        .from(releaseProducts)
        .where(and(eq(releaseProducts.releaseId, release.id), eq(releaseProducts.productId, products.id)));
      await tx.select({ id: products.id }).from(products)
        .where(or(inArray(products.id, input.productIds), exists(currentMembership)))
        .orderBy(products.id)
        .for('update');

      const rows = await tx.select({ id: products.id, releaseId: releaseProducts.releaseId })
        .from(products)
        .leftJoin(releaseProducts, eq(releaseProducts.productId, products.id))
        .where(and(inArray(products.id, input.productIds), eq(products.archived, false)));
      if (rows.length !== input.productIds.length) throw new BadRequestException('Некоторые товары не найдены');
      if (rows.some((row) => row.releaseId && row.releaseId !== release.id)) {
        throw new ConflictException('Товар уже входит в другой выпуск');
      }

      if (id) {
        await tx.update(releases).set({ title: input.title }).where(eq(releases.id, id));
        await tx.delete(releaseProducts).where(eq(releaseProducts.releaseId, id));
      }
      if (input.productIds.length) {
        await tx.insert(releaseProducts).values(input.productIds.map((productId, position) => ({
          releaseId: release.id, productId, position,
        })));
      }
      await audit(tx, actor, id ? 'release.updated' : 'release.created', release.id, { productIds: input.productIds });
      return this.readPreview(tx, release.id);
    });
  }

  async schedule(id: string, value: string, actor: Actor) {
    const time = new Date(value);
    if (!Number.isFinite(time.getTime())) throw new BadRequestException('Проверьте дату публикации');
    return this.database.transaction(async (tx) => {
      const release = await this.lockRelease(tx, id);
      if (release.status === 'published') throw new ConflictException('Выпуск уже опубликован');
      await this.validateProducts(tx, id);
      const [changed] = await tx.update(releases).set({ status: 'scheduled', scheduledAt: time })
        .where(and(eq(releases.id, id), sql`${time.toISOString()}::timestamptz > clock_timestamp()`))
        .returning({ id: releases.id });
      if (!changed) throw new BadRequestException('Время публикации должно быть в будущем');

      const job = { employeeId: actor.employeeId, runAt: time, processedAt: null };
      await tx.insert(releasePublicationOutbox).values({ releaseId: id, ...job })
        .onConflictDoUpdate({ target: releasePublicationOutbox.releaseId, set: job });
      await audit(tx, actor, release.status === 'draft' ? 'release.scheduled' : 'release.rescheduled', id, {
        scheduledAt: time.toISOString(),
      });
      return this.readPreview(tx, id);
    });
  }

  async unschedule(id: string, actor: Actor) {
    return this.database.transaction(async (tx) => {
      const release = await this.lockRelease(tx, id);
      if (release.status === 'published') throw new ConflictException('Выпуск уже опубликован');
      if (release.status === 'scheduled') {
        await tx.update(releases).set({ status: 'draft', scheduledAt: null }).where(eq(releases.id, id));
        await tx.delete(releasePublicationOutbox).where(eq(releasePublicationOutbox.releaseId, id));
        await audit(tx, actor, 'release.unscheduled', id);
      }
      return this.readPreview(tx, id);
    });
  }

  async publish(id: string, actor: Actor) {
    return this.database.transaction(async (tx) => {
      const release = await this.lockRelease(tx, id);
      if (release.status !== 'published') {
        await this.publishLocked(tx, id, actor, 'admin');
      }
      return this.readPreview(tx, id);
    });
  }

  async publishNextDue() {
    return this.database.transaction(async (tx) => {
      const [candidate] = await tx.select({ id: releases.id }).from(releasePublicationOutbox)
        .innerJoin(releases, eq(releases.id, releasePublicationOutbox.releaseId))
        .where(and(
          isNull(releasePublicationOutbox.processedAt),
          lte(releasePublicationOutbox.runAt, sql`now()`),
          eq(releases.status, 'scheduled'),
        ))
        .orderBy(releasePublicationOutbox.runAt, releases.id)
        .limit(1)
        .for('update', { of: releases, skipLocked: true });
      if (!candidate) return null;

      // Schedule changes also take the release lock. Read the job again after acquiring it.
      const [job] = await tx.select({ employeeId: releasePublicationOutbox.employeeId })
        .from(releasePublicationOutbox)
        .where(and(
          eq(releasePublicationOutbox.releaseId, candidate.id),
          isNull(releasePublicationOutbox.processedAt),
          lte(releasePublicationOutbox.runAt, sql`clock_timestamp()`),
        ));
      if (!job) return null;

      const actor = { employeeId: job.employeeId, requestId: randomUUID() };
      await this.publishLocked(tx, candidate.id, actor, 'worker');
      return { releaseId: candidate.id, requestId: actor.requestId };
    });
  }

  private async lockRelease(tx: DatabaseTransaction, id: string) {
    const [release] = await tx.select({ id: releases.id, status: releases.status })
      .from(releases).where(eq(releases.id, id)).for('update');
    if (!release) throw new NotFoundException('Выпуск не найден');
    return release;
  }

  private async readPreview(db: Pick<Database['db'], 'select'>, id: string): Promise<ReleasePreview> {
    const rows = await db.select({ release: releaseFields, product: productFields, variants: publicVariants })
      .from(releases)
      .leftJoin(releaseProducts, eq(releaseProducts.releaseId, releases.id))
      .leftJoin(products, and(eq(products.id, releaseProducts.productId), eq(products.archived, false)))
      .where(eq(releases.id, id))
      .orderBy(releaseProducts.position);

    const release = rows[0]?.release;
    if (!release) throw new NotFoundException('Выпуск не найден');
    const items = rows.flatMap(({ product, variants }) => product
      ? [{ ...product, variants, releaseId: release.id, releaseTitle: release.title }]
      : []);
    return { ...release, products: items, productCount: items.length };
  }

  private async validateProducts(tx: DatabaseTransaction, releaseId: string) {
    const rows = await tx.select({ id: products.id }).from(releaseProducts)
      .innerJoin(products, eq(products.id, releaseProducts.productId))
      .where(eq(releaseProducts.releaseId, releaseId))
      .orderBy(products.id)
      .for('update', { of: products });
    if (!rows.length) throw new BadRequestException('Добавьте хотя бы один товар в выпуск');

    // An in-flight product edit can replace its variants as the row lock is being acquired.
    const variants = tx.select({ productId: productVariants.productId }).from(productVariants)
      .where(eq(productVariants.productId, releaseProducts.productId));
    const [missing] = await tx.select({ id: releaseProducts.productId }).from(releaseProducts)
      .where(and(eq(releaseProducts.releaseId, releaseId), notExists(variants)))
      .limit(1);
    if (missing) throw new BadRequestException('У каждого товара должен быть хотя бы один размер');
  }

  private async publishLocked(tx: DatabaseTransaction, id: string, actor: { employeeId: string | null; requestId: string }, source: 'admin' | 'worker') {
    await this.validateProducts(tx, id);
    await tx.update(releases).set({ status: 'published', publishedAt: sql`clock_timestamp()` })
      .where(eq(releases.id, id));
    await tx.update(releasePublicationOutbox).set({ processedAt: sql`clock_timestamp()` })
      .where(and(eq(releasePublicationOutbox.releaseId, id), isNull(releasePublicationOutbox.processedAt)));
    await advanceCatalogRevision(tx);
    await audit(tx, actor, 'release.published', id, { source });
  }
}
