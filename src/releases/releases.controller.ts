import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiParam, ApiTags,
} from '@nestjs/swagger';
import { CsrfHeader, CurrentActor, EmployeeOnly } from '../admin-auth/admin.guards';
import { PageQuery } from '../pagination/pagination.dto';
import type { Actor } from '../database/audit';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { uuidParamPipe } from '../validation/validation-exception';
import { ReleaseInput, ReleasePage, ReleasePreview, ScheduleInput } from './releases.dto';
import { ReleasesService } from './releases.service';

const releaseIdParam = { name: 'id', schema: { type: 'string', format: 'uuid' } } as const;

@ApiTags('Админка · выпуски')
@Controller('admin/releases')
@EmployeeOnly('manage_releases')
export class ReleasesController {
  constructor(private readonly releases: ReleasesService) {}

  @Get()
  @ApiOperation({ summary: 'Список выпусков с состояниями и временем публикации' })
  @ApiOkResponse({ type: ReleasePage })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные параметры пагинации' })
  list(@Query() page: PageQuery) {
    return this.releases.list(page);
  }

  @Post()
  @CsrfHeader()
  @ApiOperation({ summary: 'Создать черновик выпуска' })
  @ApiCreatedResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные данные выпуска или товар не найден' })
  @ApiConflictResponse({ description: 'Товар уже входит в другой выпуск' })
  create(@Body() input: ReleaseInput, @CurrentActor() actor: Actor) {
    return this.releases.save(input, actor);
  }

  @Put(':id')
  @ApiParam(releaseIdParam)
  @CsrfHeader()
  @ApiOperation({ summary: 'Изменить название и состав черновика' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные данные выпуска или товар не найден' })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  @ApiConflictResponse({ description: 'Выпуск уже запланирован либо товар входит в другой выпуск' })
  update(@Param('id', uuidParamPipe) id: string, @Body() input: ReleaseInput, @CurrentActor() actor: Actor) {
    return this.releases.save(input, actor, id);
  }

  @Get(':id/preview')
  @ApiParam(releaseIdParam)
  @ApiOperation({ summary: 'Получить карточки товаров в порядке публикации' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный UUID выпуска' })
  preview(@Param('id', uuidParamPipe) id: string) {
    return this.releases.preview(id);
  }

  @Put(':id/schedule')
  @ApiParam(releaseIdParam)
  @CsrfHeader()
  @ApiOperation({ summary: 'Назначить или перенести публикацию, указав время с часовым поясом' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный UUID, время публикации или неполный выпуск' })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  @ApiConflictResponse({ description: 'Выпуск уже опубликован' })
  schedule(@Param('id', uuidParamPipe) id: string, @Body() input: ScheduleInput, @CurrentActor() actor: Actor) {
    return this.releases.schedule(id, input.scheduledAt, actor);
  }

  @Delete(':id/schedule')
  @ApiParam(releaseIdParam)
  @CsrfHeader()
  @ApiOperation({ summary: 'Снять с расписания и вернуть в черновик' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  @ApiConflictResponse({ description: 'Выпуск уже опубликован' })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный UUID выпуска' })
  unschedule(@Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor) {
    return this.releases.unschedule(id, actor);
  }

  @Post(':id/publish')
  @ApiParam(releaseIdParam)
  @HttpCode(200)
  @CsrfHeader()
  @ApiOperation({ summary: 'Опубликовать выпуск целиком. Повторный запрос возвращает тот же результат' })
  @ApiOkResponse({ type: ReleasePreview })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный UUID или выпуск не готов к публикации' })
  @ApiNotFoundResponse({ description: 'Выпуск не найден' })
  publish(@Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor) {
    return this.releases.publish(id, actor);
  }
}
