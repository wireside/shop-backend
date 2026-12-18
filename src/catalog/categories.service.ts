import { ConflictException, Injectable } from '@nestjs/common';
import { and, eq, exists } from 'drizzle-orm';
import { audit, type Actor } from '../database/audit';
import { postgresErrorCode } from '../database/database-error';
import { Database } from '../database/database.module';
import { categories, products, releaseProducts, releases } from '../database/schema';
import { CategoryInput } from './categories.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly database: Database) {}

  list(publishedOnly = false) {
    const db = this.database.db;
    const publishedProducts = db.select({ id: products.id }).from(products)
      .innerJoin(releaseProducts, eq(releaseProducts.productId, products.id))
      .innerJoin(releases, eq(releases.id, releaseProducts.releaseId))
      .where(and(eq(products.categoryId, categories.id), eq(products.archived, false), eq(releases.status, 'published')));

    return db.select().from(categories)
      .where(publishedOnly ? exists(publishedProducts) : undefined)
      .orderBy(categories.name, categories.slug);
  }

  async create(input: CategoryInput, actor: Actor) {
    try {
      return await this.database.transaction(async (tx) => {
        const [category] = await tx.insert(categories).values(input).returning();
        await audit(tx, actor, 'category.created', category.id, { ...input });
        return category;
      });
    } catch (error) {
      if (postgresErrorCode(error) === '23505') {
        throw new ConflictException('Категория с таким названием или адресом уже существует');
      }
      throw error;
    }
  }
}
