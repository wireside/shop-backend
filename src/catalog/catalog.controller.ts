import { Controller, Get, Header, NotFoundException, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiServiceUnavailableResponse, ApiTags,
} from '@nestjs/swagger';
import { and, desc, eq } from 'drizzle-orm';
import { Database } from '../database/database.module';
import { products, releaseProducts, releases } from '../database/schema';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { CatalogCache } from './catalog-cache';
import { PageQuery, PublicProduct, PublicProductPage, SlugParam, pageResult } from './catalog.dto';
import { publicProductFields } from './product-projection';

@ApiTags('Витрина')
@Controller('catalog/products')
@ApiServiceUnavailableResponse({ description: 'Каталог временно занят' })
export class CatalogController {
  constructor(private readonly database: Database, private readonly cache: CatalogCache) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Товары опубликованных выпусков, новые выпуски первыми' })
  @ApiOkResponse({ type: PublicProductPage })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные параметры пагинации' })
  list(@Query() { page, limit }: PageQuery) {
    return this.cache.read(limit === 24 && page <= 10 ? `list:${page}` : null, async () => {
      const rows = await this.releaseProducts()
        .where(eq(releases.status, 'published'))
        .orderBy(desc(releases.publishedAt), releases.id, releaseProducts.position)
        .limit(limit + 1)
        .offset((page - 1) * limit);
      return pageResult(rows, limit);
    });
  }

  @Get(':slug')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Карточка опубликованного товара с доступными размерами' })
  @ApiOkResponse({ type: PublicProduct })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный адрес товара' })
  @ApiNotFoundResponse({ description: 'Товар отсутствует в публичном каталоге' })
  async detail(@Param() { slug }: SlugParam) {
    const product = await this.cache.read(`product:${slug}`, async () => {
      const [published] = await this.releaseProducts()
        .where(and(eq(releases.status, 'published'), eq(products.slug, slug)));
      return published ?? null;
    });
    if (!product) throw new NotFoundException('Товар не найден');
    return product;
  }

  private releaseProducts() {
    return this.database.db.select(publicProductFields)
      .from(releases)
      .innerJoin(releaseProducts, eq(releaseProducts.releaseId, releases.id))
      .innerJoin(products, eq(products.id, releaseProducts.productId));
  }
}
