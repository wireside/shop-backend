import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, exists, isNull, or, sql } from 'drizzle-orm';
import { audit, type Actor } from '../database/audit';
import { postgresErrorCode } from '../database/database-error';
import { Database, type DatabaseTransaction } from '../database/database.module';
import { categories, products, productVariants, releaseProducts, releasePublicationOutbox, releases } from '../database/schema';
import { advanceCatalogRevision } from './catalog-revision';
import { AdminProductQuery, UpdateProductInput } from './catalog.dto';
import { paginate, rowCount } from '../pagination/paginate';
import { adminProductFields } from './product-projection';

function adminProducts(db: Pick<Database['db'], 'select'>) {
  return db.select({ ...adminProductFields, rowCount })
    .from(products)
    .leftJoin(releaseProducts, eq(releaseProducts.productId, products.id))
    .leftJoin(releases, eq(releases.id, releaseProducts.releaseId));
}

async function readProduct(db: Pick<Database['db'], 'select'>, id: string) {
  const [row] = await adminProducts(db).where(eq(products.id, id));
  if (!row) throw new NotFoundException('Товар не найден');
  const { rowCount: _, ...product } = row;
  return product;
}

@Injectable()
export class ProductsService {
  constructor(private readonly database: Database) {}

  async get(id: string) {
    return readProduct(this.database.db, id);
  }

  async list({ page, limit, view, search, forRelease }: AdminProductQuery) {
    const term = search?.trim();
    const matches = (column: typeof products.name | typeof productVariants.sku | typeof products.slug) =>
      sql`strpos(lower(${column}), lower(${term})) > 0`;
    const skuMatch = this.database.db.select({ id: productVariants.productId }).from(productVariants)
      .where(and(eq(productVariants.productId, products.id), matches(productVariants.sku)));
    const eligible = forRelease === 'new' ? isNull(releases.id)
      : forRelease ? or(isNull(releases.id), eq(releases.id, forRelease)) : undefined;
    return paginate({ page, limit }, (take, offset) =>
      adminProducts(this.database.db).where(and(
        eligible,
        eq(products.archived, view === 'archive'),
        view === 'draft' ? or(isNull(releases.id), eq(releases.status, 'draft')) : undefined,
        term ? or(matches(products.name), matches(products.slug), exists(skuMatch)) : undefined,
      ))
      .orderBy(desc(products.createdAt), products.id)
      .limit(take).offset(offset));
  }

  async save(input: UpdateProductInput, actor: Actor, id?: string) {
    const { variants, imageUrl, imageUrls, version, ...product } = input;
    const photos = imageUrls ?? (imageUrl === undefined ? undefined : imageUrl ? [imageUrl] : []);
    if (new Set(variants.map(({ size }) => size)).size !== variants.length ||
        new Set(variants.map(({ sku }) => sku)).size !== variants.length) {
      throw new BadRequestException('Размеры и артикулы внутри товара должны быть уникальными');
    }

    try {
      return await this.database.transaction(async (tx) => {
        const current = id ? await this.lockProduct(tx, id) : undefined;
        if (current && version !== undefined && version !== current.version) {
          throw new ConflictException('Товар уже изменён. Обновите карточку и проверьте остатки.');
        }
        await this.ensureCategory(tx, product.categoryId);
        const values = { ...product, imageUrls: photos, imageUrl: photos && (photos[0] ?? null) };
        const [{ id: productId }] = id
          ? await tx.update(products).set({ ...values, version: sql`${products.version} + 1` }).where(eq(products.id, id)).returning({ id: products.id })
          : await tx.insert(products).values(values).returning({ id: products.id });

        if (id) await tx.delete(productVariants).where(eq(productVariants.productId, productId));
        await tx.insert(productVariants).values(variants.map((variant, position) => ({
          ...variant, productId, position,
        })));
        await audit(tx, actor, id ? 'product.updated' : 'product.created', productId, { variants, categoryId: product.categoryId });
        const saved = await readProduct(tx, productId);
        if (saved.releaseStatus === 'published') await advanceCatalogRevision(tx);
        return saved;
      });
    } catch (error) {
      if (postgresErrorCode(error) === '23505') {
        throw new ConflictException('Такой адрес товара или артикул уже используется');
      }
      throw error;
    }
  }

  async setCategory(id: string, categoryId: string | null, actor: Actor) {
    return this.database.transaction(async (tx) => {
      await this.lockProduct(tx, id);
      const product = await readProduct(tx, id);
      if (product.categoryId === categoryId) return product;
      await this.ensureCategory(tx, categoryId);
      await tx.update(products).set({ categoryId, version: product.version + 1 }).where(eq(products.id, id));
      if (product.releaseStatus === 'published') await advanceCatalogRevision(tx);
      await audit(tx, actor, 'product.category_updated', id, { from: product.categoryId, to: categoryId });
      return { ...product, categoryId, version: product.version + 1 };
    });
  }

  private async ensureCategory(tx: DatabaseTransaction, id?: string | null) {
    if (!id) return;
    const [category] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.id, id));
    if (!category) throw new BadRequestException('Выбранная категория не найдена');
  }

  private async lockProduct(tx: DatabaseTransaction, id: string, includeArchived = false) {
    const [product] = await tx.select().from(products).where(eq(products.id, id)).for('update');
    if (!product) throw new NotFoundException('Товар не найден');
    if (product.archived && !includeArchived) throw new ConflictException('Сначала восстановите товар из архива');
    return product;
  }

  async changeVisibility(id: string, action: 'archive' | 'restore' | 'delete', actor: Actor) {
    return this.database.transaction(async tx => {
      // Release edits and the publication worker lock the release before its products.
      const [release] = await tx.select({ id: releases.id, status: releases.status }).from(releases)
        .innerJoin(releaseProducts, eq(releaseProducts.releaseId, releases.id))
        .where(eq(releaseProducts.productId, id)).for('update', { of: releases });
      const product = await this.lockProduct(tx, id, true);
      const [membership] = await tx.select().from(releaseProducts).where(eq(releaseProducts.productId, id));
      if (membership?.releaseId !== release?.id) throw new ConflictException('Состав выпуска изменился. Обновите карточку.');
      const archived = action === 'archive';
      if (action !== 'delete' && product.archived === archived) return;

      if (release && (action === 'delete' || release.status !== 'published')) {
        await tx.delete(releaseProducts).where(eq(releaseProducts.productId, id));
        if (release.status === 'scheduled') {
          const [remaining] = await tx.select({ id: releaseProducts.productId }).from(releaseProducts)
            .where(eq(releaseProducts.releaseId, release.id)).limit(1);
          if (!remaining) {
            await tx.delete(releasePublicationOutbox).where(eq(releasePublicationOutbox.releaseId, release.id));
            await tx.update(releases).set({ status: 'draft', scheduledAt: null }).where(eq(releases.id, release.id));
            await audit(tx, actor, 'release.unscheduled', release.id, { reason: 'empty' });
          }
        }
      }
      if (action === 'delete') {
        await tx.delete(products).where(eq(products.id, id));
      } else {
        await tx.update(products).set({ archived, version: product.version + 1 }).where(eq(products.id, id));
      }
      if (release?.status === 'published') await advanceCatalogRevision(tx);
      const events = { archive: 'product.archived', restore: 'product.restored', delete: 'product.deleted' };
      await audit(tx, actor, events[action], id, { releaseId: release?.id });
    });
  }
}
