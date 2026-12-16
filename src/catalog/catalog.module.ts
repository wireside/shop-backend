import { Module } from '@nestjs/common';
import { AuthModule } from '../admin-auth/auth.module';
import { AdminCategoriesController } from './admin-categories.controller';
import { CategoriesService } from './categories.service';
import { AdminProductsController } from './admin-products.controller';
import { CatalogCache } from './catalog-cache';
import { CatalogController } from './catalog.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminCategoriesController, AdminProductsController, CatalogController],
  providers: [CatalogCache, CategoriesService, ProductsService],
})
export class CatalogModule {}
