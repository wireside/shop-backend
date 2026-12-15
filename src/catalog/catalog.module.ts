import { Module } from '@nestjs/common';
import { AuthModule } from '../admin-auth/auth.module';
import { AdminProductsController } from './admin-products.controller';
import { CatalogCache } from './catalog-cache';
import { CatalogController } from './catalog.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminProductsController, CatalogController],
  providers: [CatalogCache, ProductsService],
})
export class CatalogModule {}
