import { timingSafeEqual } from 'node:crypto';
import {
  CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException,
  applyDecorators, createParamDecorator, SetMetadata, UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiCookieAuth, ApiForbiddenResponse, ApiHeader, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import type { Actor } from '../database/audit';
import type { AdminPermission } from './access';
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

const accessKey = Symbol('admin-access');

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    const required = this.reflector.getAllAndOverride<AdminPermission[]>(accessKey, [
      context.getHandler(), context.getClass(),
    ]);
    const { employee } = context.switchToHttp().getRequest<AdminRequest>();
    if (required?.length && !required.some(permission => employee.permissions.includes(permission))) {
      throw new ForbiddenException('У вашей учётной записи нет доступа к этому действию');
    }
    return true;
  }
}

export function RequireAccess(...permissions: AdminPermission[]) {
  return applyDecorators(
    SetMetadata(accessKey, permissions),
    ApiForbiddenResponse({ description: 'Недостаточно прав для этого действия' }),
  );
}

export function EmployeeOnly(...permissions: AdminPermission[]) {
  return applyDecorators(
    UseGuards(EmployeeGuard, AccessGuard, CsrfGuard),
    ...(permissions.length ? [RequireAccess(...permissions)] : []),
    ApiCookieAuth(adminSessionCookie),
    ApiUnauthorizedResponse({ description: 'Нет действующей сессии сотрудника' }),
  );
}

export function CsrfHeader() {
  return applyDecorators(
    ApiHeader({ name: 'X-CSRF-Token', required: true, description: 'Токен из текущей сессии' }),
    ApiForbiddenResponse({ description: 'Токен CSRF отсутствует или устарел либо недостаточно прав' }),
  );
}

export const CurrentActor = createParamDecorator((_value, context: ExecutionContext): Actor => {
  const { employee, requestId } = context.switchToHttp().getRequest<AdminRequest>();
  return { employeeId: employee.id, requestId };
});
