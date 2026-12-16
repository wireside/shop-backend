import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { audit } from '../database/audit';
import type { Database, DatabaseTransaction } from '../database/database.module';
import { adminRememberedDevices, employees } from '../database/schema';
import { lockEmployeeEmail } from './employee-lock';
import { hashPassword, verifyPassword } from './password';

export class OwnerSetupError extends Error {}

export async function ensureOwnerAbsent(db: Database['db'] | DatabaseTransaction) {
  const [owner] = await db.select({ id: employees.id }).from(employees).where(eq(employees.role, 'super_user'));
  if (owner) {
    throw new OwnerSetupError('В базе уже есть super-user. Добавляйте сотрудников через раздел «Сотрудники» в админке.');
  }
}

export async function configureOwner(database: Database, email: string, password: string, existingId?: string) {
  return database.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(734681, 1)`);
    await ensureOwnerAbsent(tx);
    await lockEmployeeEmail(tx, email);
    const [current] = await tx.select().from(employees).where(eq(employees.email, email)).for('update');
    if (current?.id !== existingId || (current && !current.active)) {
      throw new OwnerSetupError('Учётная запись изменилась во время настройки. Запустите команду ещё раз.');
    }

    let employeeId: string;
    if (current) {
      if (!await verifyPassword(password, current.passwordHash)) throw new OwnerSetupError('Текущий пароль неверен.');
      await tx.update(employees).set({
        role: 'super_user', permissions: [], sessionVersion: sql`${employees.sessionVersion} + 1`,
      }).where(eq(employees.id, current.id));
      await tx.delete(adminRememberedDevices).where(eq(adminRememberedDevices.employeeId, current.id));
      employeeId = current.id;
    } else {
      const [created] = await tx.insert(employees).values({
        email, passwordHash: await hashPassword(password), role: 'super_user',
      }).returning({ id: employees.id });
      employeeId = created.id;
    }
    await audit(tx, { employeeId, requestId: randomUUID() }, 'employee.owner_configured', employeeId, {
      promoted: !!current,
    });
  });
}
