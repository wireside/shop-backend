import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { Database } from '../database/database.module';
import { adminLoginLimits, employees } from '../database/schema';
import { employeeIdentity } from './access';
import { LoginBody } from './auth.dto';
import { verifyPassword } from './password';

@Injectable()
export class AuthService {
  constructor(private readonly database: Database) {}

  async employee(request: Request) {
    const { employeeId, employeeVersion = 0, authenticatedUntil } = request.session;
    if (!employeeId || !authenticatedUntil || authenticatedUntil <= Date.now()) return null;

    const [employee] = await this.database.db.select().from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.active, true), eq(employees.sessionVersion, employeeVersion)));
    return employee ? employeeIdentity(employee) : null;
  }

  async checkRateLimit(address: string) {
    const expired = sql`${adminLoginLimits.expiresAt} <= now()`;
    const expiresAt = sql`now() + interval '1 minute'`;
    const [limit] = await this.database.db.insert(adminLoginLimits)
      .values({ address, expiresAt, attempts: 1 })
      .onConflictDoUpdate({
        target: adminLoginLimits.address,
        set: {
          attempts: sql`CASE WHEN ${expired} THEN 1 ELSE LEAST(${adminLoginLimits.attempts} + 1, 11) END`,
          expiresAt: sql`CASE WHEN ${expired} THEN ${expiresAt} ELSE ${adminLoginLimits.expiresAt} END`,
        },
      })
      .returning({ attempts: adminLoginLimits.attempts });
    if (limit.attempts > 10) {
      throw new HttpException('Слишком много попыток. Повторите через минуту.', HttpStatus.TOO_MANY_REQUESTS);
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
