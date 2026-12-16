import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { desc, eq } from 'drizzle-orm';
import { audit, type Actor } from '../database/audit';
import { postgresErrorCode } from '../database/database-error';
import { Database, type DatabaseTransaction } from '../database/database.module';
import { categories, products, productVariants, releaseProducts, releases } from '../database/schema';
import { advanceCatalogRevision } from './catalog-revision';
import { PageQuery, ProductInput, pageResult } from './catalog.dto';
import { adminProductFields } from './product-projection';

function adminProducts(db: Pick<Database['db'], 'select'>) {
  return db.select(adminProductFields)
    .from(products)
    .leftJoin(releaseProducts, eq(releaseProducts.productId, products.id))
    .leftJoin(releases, eq(releases.id, releaseProducts.releaseId));
}

@Injectable()
export class ProductsService {
  constructor(private readonly database: Database) {}

  async list({ page, limit }: PageQuery) {
    const rows = await adminProducts(this.database.db)
      .orderBy(desc(products.createdAt), products.id)
      .limit(limit + 1)
      .offset((page - 1) * limit);
    return pageResult(rows, limit);
  }

  async save(input: ProductInput, actor: Actor, id?: string) {
    const { variants, imageUrl, imageUrls, ...product } = input;
    const photos = imageUrls ?? (imageUrl === undefined ? undefined : imageUrl ? [imageUrl] : []);
    if (new Set(variants.map(({ size }) => size)).size !== variants.length ||
        new Set(variants.map(({ sku }) => sku)).size !== variants.length) {
      throw new BadRequestException('Размеры и артикулы внутри товара должны быть уникальными');
    }

    try {
      return await this.database.transaction(async (tx) => {
        if (id) await this.lockEditableProduct(tx, id);
        await this.ensureCategory(tx, product.categoryId);
        const values = { ...product, imageUrls: photos, imageUrl: photos && (photos[0] ?? null) };
        const [{ id: productId }] = id
          ? await tx.update(products).set(values).where(eq(products.id, id)).returning({ id: products.id })
          : await tx.insert(products).values(values).returning({ id: products.id });

        if (id) await tx.delete(productVariants).where(eq(productVariants.productId, productId));
        await tx.insert(productVariants).values(variants.map((variant, position) => ({
          ...variant, productId, position,
        })));
        await audit(tx, actor, id ? 'product.updated' : 'product.created', productId, { variants, categoryId: product.categoryId });
        const [saved] = await adminProducts(tx).where(eq(products.id, productId));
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
      const [product] = await adminProducts(tx).where(eq(products.id, id));
      if (product.categoryId === categoryId) return product;
      await this.ensureCategory(tx, categoryId);
      await tx.update(products).set({ categoryId }).where(eq(products.id, id));
      if (product.releaseStatus === 'published') await advanceCatalogRevision(tx);
      await audit(tx, actor, 'product.category_updated', id, { from: product.categoryId, to: categoryId });
      return { ...product, categoryId };
    });
  }

  private async ensureCategory(tx: DatabaseTransaction, id?: string | null) {
    if (!id) return;
    const [category] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.id, id));
    if (!category) throw new BadRequestException('Выбранная категория не найдена');
  }

  private async lockProduct(tx: DatabaseTransaction, id: string) {
    const [product] = await tx.select({ id: products.id }).from(products).where(eq(products.id, id)).for('update');
    if (!product) throw new NotFoundException('Товар не найден');
  }

  private async lockEditableProduct(tx: DatabaseTransaction, id: string) {
    await this.lockProduct(tx, id);
    const [release] = await tx.select({ status: releases.status })
      .from(releaseProducts)
      .innerJoin(releases, eq(releases.id, releaseProducts.releaseId))
      .where(eq(releaseProducts.productId, id));
    if (release && release.status !== 'draft') {
      throw new ConflictException('Товар можно изменить до постановки выпуска в расписание');
    }
  }
}
