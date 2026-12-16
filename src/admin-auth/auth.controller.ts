import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags,
  ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { type AdminRequest, CsrfGuard, CsrfHeader, EmployeeOnly } from './admin.guards';
import { EmployeeEmail, LoginBody, SessionResponse } from './auth.dto';
import { AuthService } from './auth.service';
import { AcceptInvitationBody } from './staff.dto';
import { StaffService } from './staff.service';
import { adminSessionCookie, adminSessionPath, csrfToken, establishSession } from './session';

@ApiTags('Сессия администратора')
@Controller('admin/auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly staff: StaffService) {}

  @Get('session')
  @ApiOperation({ summary: 'Получить текущую сессию и токен CSRF' })
  @ApiOkResponse({ type: SessionResponse })
  async getSession(@Req() request: Request): Promise<SessionResponse> {
    return { employee: await this.auth.employee(request), csrfToken: csrfToken(request) };
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @CsrfHeader()
  @ApiOperation({ summary: 'Войти по почте и паролю и обновить идентификатор сессии' })
  @ApiOkResponse({ type: SessionResponse })
  @ApiBadRequestResponse({ type: BadRequestResponse, description: 'Некорректный формат почты или пароля' })
  @ApiUnauthorizedResponse({ description: 'Неверная почта или пароль' })
  @ApiTooManyRequestsResponse({ description: 'Превышен лимит попыток входа' })
  async login(@Req() request: Request, @Body() body: LoginBody): Promise<SessionResponse> {
    const { employee, sessionVersion } = await this.auth.verifyCredentials(body, request.ip ?? '0.0.0.0');
    return { employee, csrfToken: await establishSession(request, employee.id, sessionVersion) };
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
  @EmployeeOnly()
  @CsrfHeader()
  @ApiOperation({ summary: 'Удалить сессию из PostgreSQL и очистить cookie' })
  @ApiNoContentResponse({ description: 'Сессия завершена' })
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await new Promise<void>((resolve, reject) => {
      request.session.destroy((error) => error ? reject(error) : resolve());
    });
    response.clearCookie(adminSessionCookie, {
      path: adminSessionPath,
      httpOnly: true,
      sameSite: 'lax',
      secure: request.secure,
    });
  }
}
