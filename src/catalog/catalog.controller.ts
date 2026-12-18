import { Controller, Get, Header, NotFoundException, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags,
} from '@nestjs/swagger';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Database } from '../database/database.module';
import { categories, products, releaseProducts, releases } from '../database/schema';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { Category } from './categories.dto';
import { CategoriesService } from './categories.service';
import { CatalogCache } from './catalog-cache';
import { CatalogQuery, PublicProduct, PublicProductPage, SlugParam } from './catalog.dto';
import { paginate, rowCount } from '../pagination/paginate';
import { publicProductFields } from './product-projection';

@ApiTags('Витрина')
@Controller('catalog')
@ApiServiceUnavailableResponse({ description: 'Каталог временно занят' })
export class CatalogController {
  constructor(
    private readonly database: Database,
    private readonly cache: CatalogCache,
    private readonly categories: CategoriesService,
  ) {}

  @Get('categories')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Категории с товарами хотя бы в одном опубликованном выпуске' })
  @ApiOkResponse({ type: [Category] })
  listCategories() {
    return this.cache.read('categories', () => this.categories.list(true).execute());
  }

  @Get('products')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Товары опубликованных выпусков, новые выпуски первыми' })
  @ApiOkResponse({ type: PublicProductPage })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные параметры пагинации или фильтры товаров' })
  list(@Query() { page, limit, category, ids }: CatalogQuery) {
    const categoryId = category === undefined ? undefined
      : this.database.db.select({ id: categories.id }).from(categories).where(eq(categories.slug, category));
    return this.cache.read(!ids && !categoryId && limit === 24 && page <= 10 ? `list:${page}` : null, async () => {
      return paginate({ page, limit }, (take, offset) => this.releaseProducts()
        .where(and(eq(releases.status, 'published'), ids && inArray(products.id, ids), categoryId && eq(products.categoryId, categoryId)))
        .orderBy(desc(releases.publishedAt), releases.id, releaseProducts.position)
        .limit(take).offset(offset));
    });
  }

  @Get('products/:slug')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Карточка опубликованного товара с доступными размерами' })
  @ApiOkResponse({ type: PublicProduct })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный адрес товара' })
  @ApiNotFoundResponse({ description: 'Товар отсутствует в публичном каталоге' })
  async detail(@Param() { slug }: SlugParam) {
    const product = await this.cache.read(`product:${slug}`, async () => {
      const [row] = await this.releaseProducts()
        .where(and(eq(releases.status, 'published'), eq(products.slug, slug)));
      if (!row) return null;
      const { rowCount: _, ...published } = row;
      return published;
    });
    if (!product) throw new NotFoundException('Товар не найден');
    return product;
  }

  private releaseProducts() {
    return this.database.db.select({ ...publicProductFields, rowCount })
      .from(releases)
      .innerJoin(releaseProducts, eq(releaseProducts.releaseId, releases.id))
      .innerJoin(products, and(eq(products.id, releaseProducts.productId), eq(products.archived, false)));
  }
}
