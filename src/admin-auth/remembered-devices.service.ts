import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, eq, gt, lte, or, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { Database } from '../database/database.module';
import { adminRememberedDevices as devices, employees } from '../database/schema';
import { employeeIdentity } from './access';
import { AdminAuthConfig } from './auth-config';
import { readDeviceCookie, writeDeviceCookie } from './session';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const unexpired = gt(devices.expiresAt, sql`clock_timestamp()`);

@Injectable()
export class RememberedDevicesService {
  constructor(private readonly database: Database, private readonly config: AdminAuthConfig) {}

  async issue(employeeId: string, employeeVersion: number) {
    const token = newToken();
    const device = await this.database.transaction(async (tx) => {
      // Use the same employee-first lock order as changes to staff access.
      const [employee] = await tx.select({ id: employees.id }).from(employees)
        .where(and(eq(employees.id, employeeId), eq(employees.sessionVersion, employeeVersion), eq(employees.active, true)))
        .for('update');
      if (!employee) return null;
      await tx.delete(devices).where(and(eq(devices.employeeId, employeeId), lte(devices.expiresAt, sql`now()`)));
      const [created] = await tx.insert(devices).values({
        employeeId, employeeVersion, tokenHash: hashToken(token),
        expiresAt: this.expiration(),
      }).returning({ id: devices.id, expiresAt: devices.expiresAt });
      return { ...created, token };
    });
    return device;
  }

  async canRestore(request: Request) {
    const token = readDeviceCookie(request);
    return !!token && !!await this.find(token);
  }

  async restore(request: Request) {
    const presented = readDeviceCookie(request);
    if (!presented) return null;
    const found = await this.find(presented);
    if (!found) return null;

    const token = newToken();
    const previousTokenHash = hashToken(presented);
    const [device] = await this.database.db.update(devices).set({
      tokenHash: hashToken(token), previousTokenHash, expiresAt: this.expiration(),
    })
      .where(and(eq(devices.id, found.deviceId), eq(devices.tokenHash, previousTokenHash), unexpired))
      .returning({ id: devices.id, expiresAt: devices.expiresAt });
    // A simultaneous request or a logout may already have consumed this token.
    if (!device) return null;
    return { employee: employeeIdentity(found.employee), sessionVersion: found.employee.sessionVersion, device: { ...device, token } };
  }

  async renew(request: Request, deviceId: string) {
    const token = readDeviceCookie(request);
    if (!token || !request.res) return;
    const [device] = await this.database.db.update(devices).set({ expiresAt: this.expiration() })
      .where(and(eq(devices.id, deviceId), eq(devices.tokenHash, hashToken(token)), unexpired))
      .returning({ expiresAt: devices.expiresAt });
    if (device) writeDeviceCookie(request.res, token, device.expiresAt);
  }

  async revoke(request: Request) {
    const token = readDeviceCookie(request);
    const id = request.session.rememberedDeviceId;
    if (!token && !id) return;
    const hash = token ? hashToken(token) : undefined;
    // The replaced key can authorize revocation if logout races with restoration.
    await this.database.db.delete(devices).where(or(
      id ? eq(devices.id, id) : undefined,
      hash ? eq(devices.tokenHash, hash) : undefined,
      hash ? eq(devices.previousTokenHash, hash) : undefined,
    ));
  }

  private expiration() {
    return sql`clock_timestamp() + make_interval(secs => ${this.config.rememberDeviceMs / 1000})`;
  }

  private async find(token: string) {
    const [result] = await this.database.db.select({
      deviceId: devices.id,
      employee: {
        id: employees.id, email: employees.email, role: employees.role,
        permissions: employees.permissions, sessionVersion: employees.sessionVersion,
      },
    }).from(devices).innerJoin(employees, eq(employees.id, devices.employeeId))
      .where(and(eq(devices.tokenHash, hashToken(token)), unexpired,
        eq(employees.active, true), eq(employees.sessionVersion, devices.employeeVersion)));
    return result;
  }
}
