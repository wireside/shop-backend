import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags,
} from '@nestjs/swagger';
import { CsrfHeader, CurrentActor, EmployeeOnly } from '../admin-auth/admin.guards';
import type { Actor } from '../database/audit';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { Category, CategoryInput } from './categories.dto';
import { CategoriesService } from './categories.service';

@ApiTags('Админка · категории')
@Controller('admin/categories')
@EmployeeOnly('manage_products')
export class AdminCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @ApiOperation({ summary: 'Получить все категории для назначения товарам' })
  @ApiOkResponse({ type: [Category] })
  list() {
    return this.categories.list();
  }

  @Post()
  @CsrfHeader()
  @ApiOperation({ summary: 'Создать категорию товара' })
  @ApiCreatedResponse({ type: Category })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректное название или адрес категории' })
  @ApiConflictResponse({ description: 'Название или адрес категории уже используется' })
  create(@Body() input: CategoryInput, @CurrentActor() actor: Actor) {
    return this.categories.create(input, actor);
  }
}
