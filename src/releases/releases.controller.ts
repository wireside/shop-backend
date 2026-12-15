import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags,
} from '@nestjs/swagger';
import { CsrfHeader, CurrentActor, EmployeeOnly } from '../admin-auth/admin.guards';
import { PageQuery } from '../catalog/catalog.dto';
import type { Actor } from '../database/audit';
import { ReleaseInput, ReleasePage, ReleasePreview, ScheduleInput } from './releases.dto';
import { ReleasesService } from './releases.service';

@ApiTags('Админка · выпуски')
@Controller('admin/releases')
@EmployeeOnly()
export class ReleasesController {
  constructor(private readonly releases: ReleasesService) {}

  @Get()
  @ApiOperation({ summary: 'Список выпусков с состояниями и временем публикации' })
  @ApiOkResponse({ type: ReleasePage })
  list(@Query() page: PageQuery) {
    return this.releases.list(page);
  }

  @Post()
  @CsrfHeader()
  @ApiOperation({ summary: 'Создать черновик выпуска' })
  @ApiCreatedResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ description: 'Некорректные данные выпуска или товар не найден' })
  @ApiConflictResponse({ description: 'Товар уже входит в другой выпуск' })
  create(@Body() input: ReleaseInput, @CurrentActor() actor: Actor) {
    return this.releases.save(input, actor);
  }

  @Put(':id')
  @CsrfHeader()
  @ApiOperation({ summary: 'Изменить название и состав черновика' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ description: 'Некорректные данные выпуска или товар не найден' })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  @ApiConflictResponse({ description: 'Выпуск уже запланирован либо товар входит в другой выпуск' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() input: ReleaseInput, @CurrentActor() actor: Actor) {
    return this.releases.save(input, actor, id);
  }

  @Get(':id/preview')
  @ApiOperation({ summary: 'Получить карточки товаров в порядке публикации' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  preview(@Param('id', ParseUUIDPipe) id: string) {
    return this.releases.preview(id);
  }

  @Put(':id/schedule')
  @CsrfHeader()
  @ApiOperation({ summary: 'Назначить или перенести публикацию, указав время с часовым поясом' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ description: 'Некорректное время публикации или неполный выпуск' })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  @ApiConflictResponse({ description: 'Выпуск уже опубликован' })
  schedule(@Param('id', ParseUUIDPipe) id: string, @Body() input: ScheduleInput, @CurrentActor() actor: Actor) {
    return this.releases.schedule(id, input.scheduledAt, actor);
  }

  @Delete(':id/schedule')
  @CsrfHeader()
  @ApiOperation({ summary: 'Снять с расписания и вернуть в черновик' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  @ApiConflictResponse({ description: 'Выпуск уже опубликован' })
  unschedule(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor) {
    return this.releases.unschedule(id, actor);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @CsrfHeader()
  @ApiOperation({ summary: 'Опубликовать выпуск целиком. Повторный запрос возвращает тот же результат' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ description: 'Выпуск не готов к публикации' })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  publish(@Param('id', ParseUUIDPipe) id: string, @CurrentActor() actor: Actor) {
    return this.releases.publish(id, actor);
  }
}
