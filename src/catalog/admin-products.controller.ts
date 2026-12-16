import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags,
} from '@nestjs/swagger';
import { CsrfHeader, CurrentActor, EmployeeOnly, RequireAccess } from '../admin-auth/admin.guards';
import type { Actor } from '../database/audit';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { uuidParamPipe } from '../validation/validation-exception';
import { AdminProduct, AdminProductPage, PageQuery, ProductInput } from './catalog.dto';
import { ProductsService } from './products.service';

@ApiTags('Админка · товары')
@Controller('admin/products')
@EmployeeOnly('manage_products')
export class AdminProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  @RequireAccess('manage_products', 'manage_releases')
  @ApiOperation({ summary: 'Список товаров, включая черновики и варианты с остатками' })
  @ApiOkResponse({ type: AdminProductPage })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные параметры пагинации' })
  list(@Query() page: PageQuery) {
    return this.products.list(page);
  }

  @Post()
  @CsrfHeader()
  @ApiOperation({ summary: 'Создать товар и все варианты одной транзакцией' })
  @ApiCreatedResponse({ type: AdminProduct })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные данные товара или дублирование размеров и артикулов' })
  @ApiConflictResponse({ description: 'Адрес товара или артикул уже используется' })
  create(@Body() input: ProductInput, @CurrentActor() actor: Actor) {
    return this.products.save(input, actor);
  }

  @Patch(':id')
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @CsrfHeader()
  @ApiOperation({ summary: 'Заменить данные товара и варианты до планирования выпуска' })
  @ApiOkResponse({ type: AdminProduct })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные данные товара или дублирование размеров и артикулов' })
  @ApiNotFoundResponse({ description: 'Товар не найден' })
  @ApiConflictResponse({ description: 'Товар уже запланирован или опубликован, либо есть конфликт данных' })
  update(@Param('id', uuidParamPipe) id: string, @Body() input: ProductInput, @CurrentActor() actor: Actor) {
    return this.products.save(input, actor, id);
  }
}
