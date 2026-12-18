import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags,
} from '@nestjs/swagger';
import { CsrfHeader, CurrentActor, EmployeeOnly, RequireAccess } from '../admin-auth/admin.guards';
import type { Actor } from '../database/audit';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { uuidParamPipe } from '../validation/validation-exception';
import { AdminProduct, AdminProductPage, AdminProductQuery, ArchiveProductInput, ProductCategoryInput, ProductInput, UpdateProductInput } from './catalog.dto';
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
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные параметры пагинации, фильтра или поиска' })
  list(@Query() page: AdminProductQuery) {
    return this.products.list(page);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Карточка товара с размерами, остатками и версией' })
  @ApiOkResponse({ type: AdminProduct })
  @ApiNotFoundResponse({ description: 'Товар не найден' })
  @ApiBadRequestResponse({ type: BadRequestResponse })
  get(@Param('id', uuidParamPipe) id: string) {
    return this.products.get(id);
  }

  @Patch(':id/archive')
  @HttpCode(204)
  @CsrfHeader()
  @ApiOperation({
    summary: 'Архивировать или восстановить товар',
    description: 'Архив скрывает товар на витрине и в предпросмотре. Восстановление возвращает опубликованный товар на витрину. Из неопубликованного выпуска товар исключается, пустой выпуск снимается с расписания.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: BadRequestResponse })
  @ApiNotFoundResponse({ description: 'Товар не найден' })
  @ApiConflictResponse({ description: 'Состав выпуска изменился' })
  archive(@Param('id', uuidParamPipe) id: string, @Body() body: ArchiveProductInput, @CurrentActor() actor: Actor) {
    return this.products.changeVisibility(id, body.archived ? 'archive' : 'restore', actor);
  }

  @Delete(':id')
  @HttpCode(204)
  @CsrfHeader()
  @ApiOperation({ summary: 'Удалить товар, его варианты и связь с выпуском', description: 'Пустой выпуск снимается с расписания.' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ type: BadRequestResponse })
  @ApiNotFoundResponse({ description: 'Товар не найден' })
  @ApiConflictResponse({ description: 'Состав выпуска изменился' })
  remove(@Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor) {
    return this.products.changeVisibility(id, 'delete', actor);
  }

  @Post()
  @CsrfHeader()
  @ApiOperation({ summary: 'Создать товар и все варианты одной транзакцией' })
  @ApiCreatedResponse({ type: AdminProduct })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные данные, неизвестная категория или дублирование размеров и артикулов' })
  @ApiConflictResponse({ description: 'Адрес товара или артикул уже используется' })
  create(@Body() input: ProductInput, @CurrentActor() actor: Actor) {
    return this.products.save(input, actor);
  }

  @Patch(':id')
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @CsrfHeader()
  @ApiOperation({ summary: 'Изменить карточку и остатки, в том числе после публикации' })
  @ApiOkResponse({ type: AdminProduct })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные данные, неизвестная категория или дублирование размеров и артикулов' })
  @ApiNotFoundResponse({ description: 'Товар не найден' })
  @ApiConflictResponse({ description: 'Товар в архиве, версия устарела или занят адрес либо артикул' })
  update(@Param('id', uuidParamPipe) id: string, @Body() input: UpdateProductInput, @CurrentActor() actor: Actor) {
    return this.products.save(input, actor, id);
  }

  @Patch(':id/category')
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @CsrfHeader()
  @ApiOperation({ summary: 'Назначить или снять категорию товара без изменения статуса выпуска' })
  @ApiOkResponse({ type: AdminProduct })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный идентификатор или неизвестная категория' })
  @ApiNotFoundResponse({ description: 'Товар не найден' })
  @ApiConflictResponse({ description: 'Товар в архиве' })
  setCategory(@Param('id', uuidParamPipe) id: string, @Body() input: ProductCategoryInput, @CurrentActor() actor: Actor) {
    return this.products.setCategory(id, input.categoryId, actor);
  }
}
