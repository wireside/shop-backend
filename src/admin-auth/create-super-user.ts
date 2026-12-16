import { isEmail, maxLength, minLength } from 'class-validator';
import { eq } from 'drizzle-orm';
import { Database } from '../database/database.module';
import { employees } from '../database/schema';
import { configureOwner, ensureOwnerAbsent, OwnerSetupError } from './owner-setup';
import { newPasswordMax, newPasswordMin } from './password';

async function createSuperUser() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new OwnerSetupError('Запустите npm run super-user:create в интерактивном терминале.');
  }

  const database = new Database();
  try {
    await ensureOwnerAbsent(database.db);

    const [{ default: input }, { default: password }, { default: confirm }] = await Promise.all([
      import('@inquirer/input'), import('@inquirer/password'), import('@inquirer/confirm'),
    ]);
    const email = (await input({
      message: 'Почта владельца (super-user)',
      validate: (value) => (value.trim().length <= 254 && isEmail(value.trim())) || 'Введите корректный адрес электронной почты.',
    })).trim().toLowerCase();

    const [existing] = await database.db.select({ id: employees.id, active: employees.active })
      .from(employees).where(eq(employees.email, email));
    if (existing && !existing.active) throw new OwnerSetupError('Эта учётная запись отключена. Укажите другую почту.');
    if (existing && !await confirm({ message: 'Сделать владельцем существующего сотрудника?', default: false })) {
      throw new OwnerSetupError('Настройка отменена.');
    }
    const hidden = { mask: false, toggleMask: false };
    let secret: string;
    while (true) {
      secret = await password({
        ...hidden,
        message: existing ? 'Текущий пароль сотрудника' : `Новый пароль (от ${newPasswordMin} до ${newPasswordMax} символов)`,
        validate: (value) => (minLength(value, existing ? 1 : newPasswordMin) && maxLength(value, newPasswordMax)) || 'Проверьте длину пароля.',
      });
      if (existing || await password({ ...hidden, message: 'Повторите новый пароль' }) === secret) break;
      console.error('Пароли не совпадают. Введите новый пароль и повторите его.');
    }

    await configureOwner(database, email, secret, existing?.id);
    console.log(`Владелец настроен. Войдите в админку с почтой ${email}.`);
  } finally {
    await database.onApplicationShutdown();
  }
}

void createSuperUser().catch((error: unknown) => {
  if (error instanceof OwnerSetupError) console.error(error.message);
  else if (error instanceof Error && error.name === 'ExitPromptError') console.error('Настройка отменена.');
  else console.error('Не удалось настроить владельца. Проверьте подключение к PostgreSQL и выполните npm run db:migrate.');
  process.exitCode = 1;
});
