import { timingSafeEqual } from 'node:crypto';
import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException,
  applyDecorators, createParamDecorator, UseGuards,
} from '@nestjs/common';
import { ApiCookieAuth, ApiForbiddenResponse, ApiHeader, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import type { Actor } from '../database/audit';
import type { Employee } from './auth.dto';
import { AuthService } from './auth.service';
import { adminSessionCookie } from './session';

export interface AdminRequest extends Request {
  requestId: string;
  employee: Employee;
}

@Injectable()
export class EmployeeGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AdminRequest>();
    const employee = await this.auth.employee(request);
    if (!employee) throw new UnauthorizedException('Войдите в админку');
    request.employee = employee;
    return true;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return true;
    const supplied = request.get('x-csrf-token') ?? '';
    const expected = request.session.csrfToken;
    if (!expected || !/^[a-zA-Z0-9_-]{43}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      throw new ForbiddenException('Обновите страницу и повторите действие');
    }
    return true;
  }
}

export function EmployeeOnly() {
  return applyDecorators(
    UseGuards(EmployeeGuard, CsrfGuard),
    ApiCookieAuth(adminSessionCookie),
    ApiUnauthorizedResponse({ description: 'Нет действующей сессии сотрудника' }),
  );
}

export function CsrfHeader() {
  return applyDecorators(
    ApiHeader({ name: 'X-CSRF-Token', required: true, description: 'Токен из текущей сессии' }),
    ApiForbiddenResponse({ description: 'Токен CSRF отсутствует или устарел' }),
  );
}

export const CurrentActor = createParamDecorator((_value, context: ExecutionContext): Actor => {
  const { employee, requestId } = context.switchToHttp().getRequest<AdminRequest>();
  return { employeeId: employee.id, requestId };
});
