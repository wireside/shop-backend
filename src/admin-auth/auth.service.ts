import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { Database } from '../database/database.module';
import { adminLoginLimits, employees } from '../database/schema';
import { employeeIdentity } from './access';
import { AdminAuthConfig } from './auth-config';
import { LoginBody } from './auth.dto';
import { verifyPassword } from './password';
import { AdminDevicesService } from './admin-devices.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly database: Database,
    private readonly config: AdminAuthConfig,
    private readonly devices: AdminDevicesService,
  ) {}

  async employee(request: Request) {
    const { employeeId, employeeVersion = 0, authenticatedUntil, deviceId } = request.session;
    const legacyDeadline = authenticatedUntil ?? Infinity;
    if (!employeeId || !deviceId || legacyDeadline <= Date.now()) return null;

    const db = this.database.db;
    const [employee] = await db.select({
      id: employees.id, email: employees.email, role: employees.role, permissions: employees.permissions,
    }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.active, true),
      eq(employees.sessionVersion, employeeVersion)));
    if (!employee || legacyDeadline <= Date.now()) return null;

    if (!await this.devices.touch(request, deviceId, employeeId, employeeVersion)) return null;

    // Upgrade only an authenticated, still-valid legacy session.
    delete request.session.authenticatedUntil;
    request.session.cookie.maxAge = this.config.sessionMs;
    return employeeIdentity(employee);
  }

  async checkRateLimit(address: string) {
    const expired = sql`${adminLoginLimits.expiresAt} <= now()`;
    const maxAttempts = this.config.maxLoginAttempts;
    const expiresAt = sql`now() + make_interval(secs => ${this.config.loginWindowSeconds})`;
    const [limit] = await this.database.db.insert(adminLoginLimits)
      .values({ address, expiresAt, attempts: 1 })
      .onConflictDoUpdate({
        target: adminLoginLimits.address,
        set: {
          attempts: sql`CASE WHEN ${expired} THEN 1 ELSE LEAST(${adminLoginLimits.attempts}::bigint + 1, ${maxAttempts + 1}::bigint) END`,
          expiresAt: sql`CASE WHEN ${expired} THEN ${expiresAt} ELSE ${adminLoginLimits.expiresAt} END`,
        },
      })
      .returning({ attempts: adminLoginLimits.attempts });
    if (limit.attempts > maxAttempts) {
      throw new HttpException('Слишком много попыток. Попробуйте позже.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async verifyCredentials({ email, password }: LoginBody, address: string) {
    await this.checkRateLimit(address);
    const [employee] = await this.database.db.select().from(employees)
      .where(and(eq(employees.email, email.toLowerCase()), eq(employees.active, true)));
    const valid = await verifyPassword(password, employee?.passwordHash);
    if (!employee || !valid) throw new UnauthorizedException('Неверная почта или пароль');
    return { employee: employeeIdentity(employee), sessionVersion: employee.sessionVersion };
  }
}
