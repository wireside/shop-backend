import { Controller, Delete, Get, HttpCode, Param, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse,
  ApiOperation, ApiParam, ApiProperty, ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { Actor } from '../database/audit';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { uuidParamPipe } from '../validation/validation-exception';
import { type AdminRequest, CsrfHeader, CurrentActor, EmployeeOnly } from './admin.guards';
import { AdminDevicesService } from './admin-devices.service';
import { clearDeviceCookie, destroySession } from './session';

class AdminDevice {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Chrome · macOS' })
  label!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastSeenAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: Date;

  @ApiProperty()
  remembered!: boolean;

  @ApiProperty()
  current!: boolean;
}

@ApiTags('Сессия администратора')
@Controller('admin/auth/devices')
@EmployeeOnly()
export class AdminDevicesController {
  constructor(private readonly devices: AdminDevicesService) {}

  @Get()
  @ApiOperation({ summary: 'Получить активные устройства своего аккаунта' })
  @ApiOkResponse({ type: [AdminDevice] })
  list(@Req() request: AdminRequest, @CurrentActor() actor: Actor) {
    return this.devices.list(request, actor.employeeId);
  }

  @Delete(':id')
  @HttpCode(204)
  @CsrfHeader()
  @ApiParam({ name: 'id', schema: { type: 'string', format: 'uuid' } })
  @ApiOperation({ summary: 'Завершить сессии выбранного устройства и отозвать восстановление входа' })
  @ApiNoContentResponse({ description: 'Доступ с устройства завершён' })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный идентификатор' })
  @ApiNotFoundResponse({ description: 'Устройство не найдено в своём аккаунте' })
  async revoke(
    @Req() request: AdminRequest, @Res({ passthrough: true }) response: Response,
    @Param('id', uuidParamPipe) id: string, @CurrentActor() actor: Actor,
  ) {
    await this.devices.revokeOwned(id, actor);
    if (id === request.session.deviceId) {
      clearDeviceCookie(response);
      await destroySession(request, response);
    }
  }
}
