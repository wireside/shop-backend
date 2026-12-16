import { Injectable } from '@nestjs/common';

function positiveInteger(name: string, fallback: number, previousName?: string) {
  const value = process.env[name] ?? (previousName && process.env[previousName]) ?? String(fallback);
  const parsed = Number(value);
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed >= 2_147_483_647) {
    throw new Error(`${name} must be a positive 32-bit integer`);
  }
  return parsed;
}

@Injectable()
export class AdminAuthConfig {
  readonly sessionMs = positiveInteger('ADMIN_SESSION_SECONDS', 28_800, 'ADMIN_SESSION_IDLE_SECONDS') * 1000;
  readonly rememberDeviceMs = positiveInteger('ADMIN_REMEMBER_DEVICE_SECONDS', 604_800) * 1000;
  readonly maxLoginAttempts = positiveInteger('ADMIN_LOGIN_MAX_ATTEMPTS', 10);
  readonly loginWindowSeconds = positiveInteger('ADMIN_LOGIN_WINDOW_SECONDS', 60);
}
