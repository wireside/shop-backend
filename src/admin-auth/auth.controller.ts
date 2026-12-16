import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiCookieAuth, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags,
  ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { type AdminRequest, CsrfGuard, CsrfHeader } from './admin.guards';
import { AdminAuthConfig } from './auth-config';
import { EmployeeEmail, LoginBody, SessionResponse } from './auth.dto';
import { AuthService } from './auth.service';
import { RememberedDevicesService } from './remembered-devices.service';
import { AcceptInvitationBody } from './staff.dto';
import { StaffService } from './staff.service';
import {
  clearDeviceCookie, csrfToken, destroySession, establishSession, readDeviceCookie, rememberedDeviceCookie, writeDeviceCookie,
} from './session';

@ApiTags('Сессия администратора')
@Controller('admin/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly staff: StaffService,
    private readonly devices: RememberedDevicesService,
    private readonly config: AdminAuthConfig,
  ) {}

  @Get('session')
  @ApiOperation({ summary: 'Проверить и продлить текущую сессию, получить токен CSRF' })
  @ApiOkResponse({ type: SessionResponse })
  async getSession(@Req() request: Request): Promise<SessionResponse> {
    const employee = await this.auth.employee(request);
    return { employee, csrfToken: csrfToken(request), canRestore: !employee && await this.devices.canRestore(request) };
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @CsrfHeader()
  @ApiOperation({ summary: 'Войти по почте и паролю и обновить идентификатор сессии' })
  @ApiOkResponse({ type: SessionResponse })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректные данные входа или настройка запоминания устройства' })
  @ApiUnauthorizedResponse({ description: 'Неверная почта или пароль' })
  @ApiTooManyRequestsResponse({ description: 'Превышен лимит попыток входа' })
  async login(
    @Req() request: Request, @Res({ passthrough: true }) response: Response, @Body() body: LoginBody,
  ): Promise<SessionResponse> {
    const { employee, sessionVersion } = await this.auth.verifyCredentials(body, request.ip ?? '0.0.0.0');
    const hadDeviceCookie = !!readDeviceCookie(request);
    await this.devices.revoke(request);
    const device = body.rememberDevice ? await this.devices.issue(employee.id, sessionVersion) : undefined;
    if (body.rememberDevice && !device) throw new UnauthorizedException('Доступ изменился. Войдите снова');
    const token = await establishSession(request, employee.id, sessionVersion, this.config, device ?? undefined);
    if (device) writeDeviceCookie(response, device.token, device.expiresAt);
    else if (hadDeviceCookie) clearDeviceCookie(response);
    return { employee, csrfToken: token, canRestore: false };
  }

  @Post('restore')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @CsrfHeader()
  @ApiCookieAuth(rememberedDeviceCookie)
  @ApiOperation({ summary: 'Восстановить сессию на запомненном устройстве и заменить ключ устройства' })
  @ApiOkResponse({ type: SessionResponse })
  @ApiUnauthorizedResponse({ description: 'Устройство не запомнено, ключ истёк или доступ отозван' })
  async restore(
    @Req() request: Request, @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    const active = await this.auth.employee(request);
    if (active) return { employee: active, csrfToken: csrfToken(request), canRestore: false };

    const restored = await this.devices.restore(request);
    if (!restored) throw new UnauthorizedException('Не удалось восстановить сессию. Войдите снова');
    const { employee, sessionVersion, device } = restored;
    const token = await establishSession(request, employee.id, sessionVersion, this.config, device);
    writeDeviceCookie(response, device.token, device.expiresAt);
    return { employee, csrfToken: token, canRestore: false };
  }

  @Post('invitations/accept')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @CsrfHeader()
  @ApiOperation({ summary: 'Принять одноразовое приглашение и установить пароль' })
  @ApiOkResponse({ type: EmployeeEmail })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Приглашение недействительно или входные данные некорректны' })
  @ApiTooManyRequestsResponse({ description: 'Превышен лимит попыток' })
  async acceptInvitation(@Req() request: AdminRequest, @Body() body: AcceptInvitationBody): Promise<EmployeeEmail> {
    await this.auth.checkRateLimit(request.ip ?? '0.0.0.0');
    return this.staff.accept(body, request.requestId);
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @CsrfHeader()
  @ApiOperation({ summary: 'Завершить сессию и отозвать запоминание текущего устройства' })
  @ApiNoContentResponse({ description: 'Сессия и запоминание устройства отозваны' })
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.devices.revoke(request);
    clearDeviceCookie(response);
    await destroySession(request, response);
  }
}
