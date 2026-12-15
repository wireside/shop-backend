import { randomUUID } from 'node:crypto';
import { isEmail } from 'class-validator';
import { DrizzleQueryError } from 'drizzle-orm';
import { Database } from '../database/database.module';
import { audit } from '../database/audit';
import { employees } from '../database/schema';
import { hashPassword } from './password';

async function createEmployee() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || email.length > 254 || !isEmail(email) || !password || password.length < 15 || password.length > 256) {
    throw new Error('Укажите ADMIN_EMAIL и ADMIN_PASSWORD (от 15 до 256 символов)');
  }
  const database = new Database();
  try {
    const passwordHash = await hashPassword(password);
    const id = await database.transaction(async (tx) => {
      const [employee] = await tx.insert(employees).values({ email, passwordHash })
        .onConflictDoNothing({ target: employees.email })
        .returning({ id: employees.id });
      const employeeId = employee?.id;
      if (!employeeId) throw new Error('Сотрудник с такой почтой уже существует');
      await audit(tx, { employeeId, requestId: randomUUID() }, 'employee.created', employeeId, { source: 'cli' });
      return employeeId;
    });
    console.log(JSON.stringify({ event: 'employee.created', employeeId: id }));
  } finally {
    await database.onApplicationShutdown();
  }
}

void createEmployee().catch((error: unknown) => {
  const message = error instanceof Error && !(error instanceof DrizzleQueryError) && !('code' in error) ? error.message : 'Не удалось создать сотрудника';
  console.error(message);
  process.exitCode = 1;
});
