import { createHash, randomBytes } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, exists, gt, inArray, isNotNull, lte, or, SQL, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { audit, type Actor } from '../database/audit';
import { Database, type DatabaseTransaction } from '../database/database.module';
import { adminDevices, adminSessions, employees } from '../database/schema';
import { employeeIdentity } from './access';
import { AdminAuthConfig } from './auth-config';
import { readDeviceCookie, writeDeviceCookie } from './session';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const unexpired = gt(adminDevices.expiresAt, sql`clock_timestamp()`);
const sessionDevice = sql<string>`${adminSessions.sess}->>'deviceId'`;

function browserLabel(userAgent = '') {
  const agent = userAgent.slice(0, 512);
  const browser = [
    [/Edg(?:A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/Firefox\/|FxiOS\//, 'Firefox'],
    [/Chrome\/|CriOS\//, 'Chrome'], [/Safari\//, 'Safari'],
  ] as const;
  const system = [
    [/iPhone|iPad|iPod/, 'iOS'], [/Android/, 'Android'], [/Windows/, 'Windows'],
    [/Macintosh|Mac OS X/, 'macOS'], [/Linux/, 'Linux'],
  ] as const;
  const browserName = browser.find(([pattern]) => pattern.test(agent))?.[1] ?? 'Браузер';
  const systemName = system.find(([pattern]) => pattern.test(agent))?.[1];
  return systemName ? `${browserName} · ${systemName}` : browserName;
}

@Injectable()
export class AdminDevicesService {
  constructor(private readonly database: Database, private readonly config: AdminAuthConfig) {}

  async issue(request: Request, employeeId: string, employeeVersion: number, remember: boolean) {
    const token = remember ? newToken() : undefined;
    return this.database.transaction(async (tx) => {
      const [employee] = await tx.select({ id: employees.id }).from(employees)
        .where(and(eq(employees.id, employeeId), eq(employees.sessionVersion, employeeVersion), eq(employees.active, true)))
        .for('update');
      if (!employee) return null;
      await tx.delete(adminDevices).where(and(eq(adminDevices.employeeId, employeeId), lte(adminDevices.expiresAt, sql`now()`)));
      const [created] = await tx.insert(adminDevices).values({
        employeeId, employeeVersion,
        tokenHash: token ? hashToken(token) : null,
        label: browserLabel(request.get('user-agent')),
        lastSeenAt: sql`clock_timestamp()`,
        expiresAt: this.expiration(remember ? this.config.rememberDeviceMs : this.config.sessionMs),
      }).returning({ id: adminDevices.id, expiresAt: adminDevices.expiresAt });
      return { ...created, token };
    });
  }

  async list(
    employeeId: string, employeeVersion: number, currentId?: string, db: Pick<Database['db'], 'select'> = this.database.db,
  ) {
    const liveSession = db.select({ sid: adminSessions.sid }).from(adminSessions)
      .where(and(eq(sessionDevice, sql<string>`${adminDevices.id}::text`),
        gt(adminSessions.expire, sql`now() AT TIME ZONE 'UTC'`)));
    const rows = await db.select({
      id: adminDevices.id,
      label: adminDevices.label,
      lastSeenAt: adminDevices.lastSeenAt,
      expiresAt: adminDevices.expiresAt,
      remembered: sql<boolean>`${adminDevices.tokenHash} IS NOT NULL`,
    }).from(adminDevices)
      .where(and(eq(adminDevices.employeeId, employeeId),
        eq(adminDevices.employeeVersion, employeeVersion), unexpired,
        or(isNotNull(adminDevices.tokenHash), exists(liveSession))))
      .orderBy(desc(sql`${adminDevices.lastSeenAt} IS NOT NULL`), desc(adminDevices.lastSeenAt), adminDevices.id);

    return rows.map(device => ({
      ...device, label: device.label ?? 'Браузер', current: device.id === currentId,
    })).sort((a, b) => Number(b.current) - Number(a.current));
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
    const [device] = await this.database.db.update(adminDevices).set({
      tokenHash: hashToken(token), previousTokenHash,
      expiresAt: this.expiration(this.config.rememberDeviceMs),
      lastSeenAt: sql`clock_timestamp()`,
      label: browserLabel(request.get('user-agent')),
    }).where(and(eq(adminDevices.id, found.deviceId), eq(adminDevices.tokenHash, previousTokenHash), unexpired))
      .returning({ id: adminDevices.id, expiresAt: adminDevices.expiresAt });
    if (!device) return null;
    return { employee: employeeIdentity(found.employee), sessionVersion: found.employee.sessionVersion, device: { ...device, token } };
  }

  async touch(request: Request, deviceId: string, employeeId: string, employeeVersion: number) {
    const token = readDeviceCookie(request);
    const hash = token ? hashToken(token) : null;
    const [device] = await this.database.db.update(adminDevices).set({
      lastSeenAt: sql`clock_timestamp()`,
      label: sql`coalesce(${adminDevices.label}, ${browserLabel(request.get('user-agent'))})`,
      expiresAt: sql`CASE
        WHEN ${adminDevices.tokenHash} IS NULL THEN ${this.expiration(this.config.sessionMs)}
        WHEN ${adminDevices.tokenHash} = ${hash} THEN ${this.expiration(this.config.rememberDeviceMs)}
        ELSE ${adminDevices.expiresAt}
      END`,
    }).where(and(eq(adminDevices.id, deviceId), eq(adminDevices.employeeId, employeeId),
      eq(adminDevices.employeeVersion, employeeVersion), unexpired))
      .returning({ tokenHash: adminDevices.tokenHash, expiresAt: adminDevices.expiresAt });

    if (token && device?.tokenHash === hash && request.res) {
      writeDeviceCookie(request.res, token, device.expiresAt);
    }
    return !!device;
  }

  async revokeCurrent(request: Request) {
    const token = readDeviceCookie(request);
    const id = request.session.deviceId;
    if (!token && !id) return;
    const hash = token ? hashToken(token) : undefined;
    // A replaced key can still end the device if logout races with restoration.
    await this.database.transaction(tx => this.revoke(tx, or(
      id ? eq(adminDevices.id, id) : undefined,
      hash ? eq(adminDevices.tokenHash, hash) : undefined,
      hash ? eq(adminDevices.previousTokenHash, hash) : undefined,
    )!));
  }

  async revokeOwned(id: string, actor: Actor) {
    await this.database.transaction(async (tx) => {
      // Match the employee-first lock order used when changing staff access.
      await tx.select({ id: employees.id }).from(employees).where(eq(employees.id, actor.employeeId)).for('key share');
      await this.revokeEmployeeDevice(tx, id, actor.employeeId, actor);
    });
  }

  async revokeEmployeeDevice(tx: DatabaseTransaction, id: string, employeeId: string, actor: Actor) {
    const revoked = await this.revoke(tx, and(eq(adminDevices.id, id), eq(adminDevices.employeeId, employeeId))!);
    if (!revoked.length) throw new NotFoundException('Устройство не найдено в этом аккаунте');
    await audit(tx, actor, 'employee.device_revoked', id, { employeeId });
  }

  async revokeEmployeeDevices(tx: DatabaseTransaction, employeeId: string) {
    await this.revoke(tx, eq(adminDevices.employeeId, employeeId));
  }

  private async revoke(tx: DatabaseTransaction, filter: SQL) {
    const revoked = await tx.delete(adminDevices).where(filter).returning({ id: adminDevices.id });
    if (revoked.length) await tx.delete(adminSessions).where(inArray(sessionDevice, revoked.map(({ id }) => id)));
    return revoked;
  }

  private expiration(milliseconds: number) {
    return sql`clock_timestamp() + make_interval(secs => ${milliseconds / 1000})`;
  }

  private async find(token: string) {
    const [result] = await this.database.db.select({
      deviceId: adminDevices.id,
      employee: {
        id: employees.id, email: employees.email, role: employees.role,
        permissions: employees.permissions, sessionVersion: employees.sessionVersion,
      },
    }).from(adminDevices).innerJoin(employees, eq(employees.id, adminDevices.employeeId))
      .where(and(eq(adminDevices.tokenHash, hashToken(token)), unexpired,
        eq(employees.active, true), eq(employees.sessionVersion, adminDevices.employeeVersion)));
    return result;
  }
}
