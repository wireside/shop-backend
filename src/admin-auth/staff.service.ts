import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import { PageQuery, pageResult } from '../catalog/catalog.dto';
import { Actor, audit } from '../database/audit';
import { Database, DatabaseTransaction } from '../database/database.module';
import { adminRememberedDevices, employeeInvitations, employees } from '../database/schema';
import { employeeIdentity, type StaffRole } from './access';
import { lockEmployeeEmail } from './employee-lock';
import { hashPassword } from './password';
import { AcceptInvitationBody, InviteEmployeeBody, UpdateEmployeeBody } from './staff.dto';

const invitationFields = {
  id: employeeInvitations.id, email: employeeInvitations.email,
  role: employeeInvitations.role, expiresAt: employeeInvitations.expiresAt,
};
const pending = and(isNull(employeeInvitations.acceptedAt), isNull(employeeInvitations.revokedAt));
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

function requireManager(employee?: typeof employees.$inferSelect, role?: StaffRole) {
  if (!employee?.active || employee.role === 'employee' || (role === 'admin' && employee.role !== 'super_user')) {
    throw new ForbiddenException('У вашей учётной записи нет доступа к этому действию');
  }
}

function staffMember(employee: typeof employees.$inferSelect) {
  return { ...employeeIdentity(employee), active: employee.active };
}

@Injectable()
export class StaffService {
  constructor(private readonly database: Database) {}

  async list({ page, limit }: PageQuery) {
    const rows = await this.database.db.select().from(employees)
      .orderBy(employees.email).limit(limit + 1).offset((page - 1) * limit);
    return pageResult(rows.map(staffMember), limit);
  }

  async update(id: string, input: UpdateEmployeeBody, actor: Actor) {
    const { role, active, revokeSessions = true } = input;
    if (id === actor.employeeId) throw new ForbiddenException('Нельзя изменить собственный доступ');
    return this.database.transaction(async (tx) => {
      const records = await tx.select().from(employees)
        .where(inArray(employees.id, [actor.employeeId, id])).orderBy(employees.id).for('update');
      const manager = records.find(employee => employee.id === actor.employeeId);
      requireManager(manager, role);
      const employee = records.find(record => record.id === id);
      if (!employee) throw new NotFoundException('Сотрудник не найден');
      if (employee.role === 'super_user') throw new ForbiddenException('Доступ владельца защищён');
      requireManager(manager, employee.role);

      if (role === 'admin' && input.permissions.length) {
        throw new BadRequestException('Для администратора действуют все права');
      }
      const permissions = [...input.permissions].sort();
      if (employee.role === role && employee.active === active &&
          permissions.join(',') === [...employee.permissions].sort().join(',')) return staffMember(employee);

      const sessionsRevoked = revokeSessions || employee.active !== active;
      const [updated] = await tx.update(employees).set({
        role, active, permissions,
        sessionVersion: sessionsRevoked ? sql`${employees.sessionVersion} + 1` : employee.sessionVersion,
      }).where(eq(employees.id, id)).returning();
      if (sessionsRevoked) await tx.delete(adminRememberedDevices).where(eq(adminRememberedDevices.employeeId, id));
      await audit(tx, actor, 'employee.access_updated', id, {
        sessionsRevoked,
        before: { role: employee.role, permissions: employee.permissions, active: employee.active },
        after: { role: updated.role, permissions: updated.permissions, active: updated.active },
      });
      return staffMember(updated);
    });
  }

  async listInvitations({ page, limit }: PageQuery, actor: Actor) {
    const [manager] = await this.database.db.select().from(employees).where(eq(employees.id, actor.employeeId));
    requireManager(manager);
    const rows = await this.database.db.select(invitationFields).from(employeeInvitations)
      .where(and(pending, gt(employeeInvitations.expiresAt, sql`now()`),
        manager.role === 'super_user' ? undefined : eq(employeeInvitations.role, 'employee')))
      .orderBy(desc(employeeInvitations.createdAt), employeeInvitations.id)
      .limit(limit + 1).offset((page - 1) * limit);
    return pageResult(rows, limit);
  }

  async invite({ role, email: address }: InviteEmployeeBody, actor: Actor) {
    const email = address.toLowerCase();
    const token = randomBytes(32).toString('base64url');
    return this.database.transaction(async (tx) => {
      await lockEmployeeEmail(tx, email);
      await this.lockManager(tx, actor, role);
      await tx.update(employeeInvitations).set({ revokedAt: sql`now()` })
        .where(and(eq(employeeInvitations.email, email), pending, lte(employeeInvitations.expiresAt, sql`now()`)));
      const [existing] = await tx.select({ id: employees.id }).from(employees).where(eq(employees.email, email));
      if (existing) throw new ConflictException('Сотрудник с такой почтой уже существует');

      const [invitation] = await tx.insert(employeeInvitations).values({
        email, role, tokenHash: tokenHash(token), createdBy: actor.employeeId,
        expiresAt: sql`now() + interval '24 hours'`,
      }).onConflictDoNothing().returning(invitationFields);
      if (!invitation) throw new ConflictException('Для этой почты уже есть действующее приглашение');
      await audit(tx, actor, 'employee.invited', invitation.id, { email, role });
      return { ...invitation, token };
    });
  }

  async revoke(id: string, actor: Actor) {
    await this.database.transaction(async (tx) => {
      const manager = await this.lockManager(tx, actor);
      const [invitation] = await tx.update(employeeInvitations).set({ revokedAt: sql`now()` })
        .where(and(eq(employeeInvitations.id, id), pending, gt(employeeInvitations.expiresAt, sql`now()`),
          manager.role === 'super_user' ? undefined : eq(employeeInvitations.role, 'employee')))
        .returning(invitationFields);
      if (!invitation) throw new NotFoundException('Действующее приглашение не найдено');
      await audit(tx, actor, 'employee.invitation_revoked', id, { email: invitation.email, role: invitation.role });
    });
  }

  async accept({ token, password }: AcceptInvitationBody, requestId: string) {
    return this.database.transaction(async (tx) => {
      const invalid = () => new BadRequestException('Приглашение недействительно или срок его действия истёк');
      const valid = and(eq(employeeInvitations.tokenHash, tokenHash(token)), pending,
        gt(employeeInvitations.expiresAt, sql`clock_timestamp()`));
      const [candidate] = await tx.select({ email: employeeInvitations.email }).from(employeeInvitations).where(valid);
      if (!candidate) throw invalid();
      await lockEmployeeEmail(tx, candidate.email);
      const [invitation] = await tx.select(invitationFields).from(employeeInvitations).where(valid).for('update');
      if (!invitation) throw invalid();

      const [employee] = await tx.insert(employees).values({
        email: invitation.email, role: invitation.role, passwordHash: await hashPassword(password),
      }).onConflictDoNothing({ target: employees.email }).returning();
      if (!employee) throw invalid();
      await tx.update(employeeInvitations).set({ acceptedAt: sql`now()` }).where(eq(employeeInvitations.id, invitation.id));
      await audit(tx, { employeeId: employee.id, requestId }, 'employee.invitation_accepted', invitation.id, { role: employee.role });
      return { email: employee.email };
    });
  }

  private async lockManager(tx: DatabaseTransaction, actor: Actor, role?: StaffRole) {
    const [manager] = await tx.select().from(employees).where(eq(employees.id, actor.employeeId)).for('update');
    requireManager(manager, role);
    return manager;
  }
}
