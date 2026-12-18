import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiNoContentResponse,
  ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags,
} from '@nestjs/swagger';
import { PageQuery } from '../pagination/pagination.dto';
import type { Actor } from '../database/audit';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { uuidParamPipe } from '../validation/validation-exception';
import { CsrfHeader, CurrentActor, EmployeeOnly } from './admin.guards';
import { AdminDevice } from './admin-devices.dto';
import { CreatedInvitation, InvitationPage, InviteEmployeeBody, StaffMember, StaffPage, UpdateEmployeeBody } from './staff.dto';
import { StaffService } from './staff.service';

@ApiTags('Админка · сотрудники')
@Controller('admin/staff')
@EmployeeOnly('manage_staff')
@ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные входные данные' })
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @ApiOperation({ summary: 'Посмотреть сотрудников и их действующие права' })
  @ApiOkResponse({ type: StaffPage })
  list(@Query() page: PageQuery) {
    return this.staff.list(page);
  }

  @Get('invitations')
  @ApiOperation({ summary: 'Посмотреть действующие приглашения, доступные для отзыва' })
  @ApiOkResponse({ type: InvitationPage })
  listInvitations(@Query() page: PageQuery, @CurrentActor() actor: Actor) {
    return this.staff.listInvitations(page, actor);
  }

  @Post('invitations')
  @CsrfHeader()
  @ApiOperation({ summary: 'Создать одноразовое приглашение на 24 часа', description: 'Пригласить администратора может владелец.' })
  @ApiCreatedResponse({ type: CreatedInvitation })
  @ApiConflictResponse({ description: 'Почта занята или уже есть действующее приглашение' })
  invite(@Body() body: InviteEmployeeBody, @CurrentActor() actor: Actor) {
    return this.staff.invite(body, actor);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @CsrfHeader()
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOperation({ summary: 'Отозвать действующее приглашение' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Действующее приглашение не найдено' })
  revoke(@Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor) {
    return this.staff.revoke(id, actor);
  }

  @Get(':id/devices')
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOperation({ summary: 'Посмотреть активные устройства сотрудника' })
  @ApiOkResponse({ type: [AdminDevice] })
  @ApiNotFoundResponse({ description: 'Сотрудник не найден' })
  listDevices(@Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor) {
    return this.staff.listDevices(id, actor);
  }

  @Delete(':id/devices/:deviceId')
  @HttpCode(204)
  @CsrfHeader()
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiParam({ name: 'deviceId', schema: { type: 'string', format: 'uuid' } })
  @ApiOperation({ summary: 'Завершить доступ сотрудника с выбранного устройства' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Сотрудник или устройство не найдены' })
  revokeDevice(
    @Param('id', uuidParamPipe) id: string, @Param('deviceId', uuidParamPipe) deviceId: string, @CurrentActor() actor: Actor,
  ) {
    return this.staff.revokeDevice(id, deviceId, actor);
  }

  @Delete(':id/sessions')
  @HttpCode(204)
  @CsrfHeader()
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOperation({ summary: 'Завершить все сессии сотрудника и отозвать запомненные устройства' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Сотрудник не найден' })
  revokeSessions(@Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor) {
    return this.staff.revokeSessions(id, actor);
  }

  @Delete(':id')
  @HttpCode(204)
  @CsrfHeader()
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOperation({
    summary: 'Удалить сотрудника и завершить все его сессии',
    description: 'Действующие приглашения от сотрудника отзываются. Удалить администратора может только владелец. Свой аккаунт и владельца удалить нельзя.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Сотрудник не найден' })
  remove(@Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor) {
    return this.staff.remove(id, actor);
  }

  @Patch(':id')
  @CsrfHeader()
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOperation({
    summary: 'Изменить имя, роль, права и статус сотрудника',
    description: 'Назначить роль администратора или изменить доступ администратора может владелец. По умолчанию изменение завершает действующие сессии. При изменении активности учётной записи сессии завершаются всегда.',
  })
  @ApiOkResponse({ type: StaffMember })
  @ApiNotFoundResponse({ description: 'Сотрудник не найден' })
  update(@Param('id', uuidParamPipe) id: string, @Body() body: UpdateEmployeeBody, @CurrentActor() actor: Actor) {
    return this.staff.update(id, body, actor);
  }
}
