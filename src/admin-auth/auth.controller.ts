import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse, ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags,
  ApiTooManyRequestsResponse, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { BadRequestResponse } from '../validation/bad-request.dto';
import { CsrfGuard, CsrfHeader, EmployeeOnly } from './admin.guards';
import { LoginBody, SessionResponse } from './auth.dto';
import { AuthService } from './auth.service';
import { adminSessionCookie, adminSessionPath, csrfToken, establishSession } from './session';

@ApiTags('Сессия администратора')
@Controller('admin/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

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
    const employee = await this.auth.verifyCredentials(body, request.ip ?? '0.0.0.0');
    return { employee, csrfToken: await establishSession(request, employee.id) };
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
