import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, exists, gt, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { Database } from '../database/database.module';
import { adminLoginLimits, adminRememberedDevices, employees } from '../database/schema';
import { employeeIdentity } from './access';
import { AdminAuthConfig } from './auth-config';
import { LoginBody } from './auth.dto';
import { verifyPassword } from './password';
import { RememberedDevicesService } from './remembered-devices.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly database: Database,
    private readonly config: AdminAuthConfig,
    private readonly devices: RememberedDevicesService,
  ) {}

  async employee(request: Request) {
    const { employeeId, employeeVersion = 0, authenticatedUntil, rememberedDeviceId } = request.session;
    const legacyDeadline = authenticatedUntil ?? Infinity;
    if (!employeeId || legacyDeadline <= Date.now()) return null;

    const db = this.database.db;
    const device = rememberedDeviceId ? db.select({ id: adminRememberedDevices.id })
      .from(adminRememberedDevices)
      .where(and(eq(adminRememberedDevices.id, rememberedDeviceId),
        eq(adminRememberedDevices.employeeId, employees.id),
        eq(adminRememberedDevices.employeeVersion, employees.sessionVersion),
        gt(adminRememberedDevices.expiresAt, sql`clock_timestamp()`))) : undefined;
    const [employee] = await db.select({
      id: employees.id, email: employees.email, role: employees.role, permissions: employees.permissions,
    }).from(employees).where(and(eq(employees.id, employeeId), eq(employees.active, true),
      eq(employees.sessionVersion, employeeVersion), device && exists(device)));
    if (!employee || legacyDeadline <= Date.now()) return null;

    request.session.cookie.maxAge = Math.min(this.config.sessionMs, legacyDeadline - Date.now());
    if (rememberedDeviceId) await this.devices.renew(request, rememberedDeviceId);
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
