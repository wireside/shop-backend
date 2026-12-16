import { Injectable } from '@nestjs/common';

function positiveInteger(name: string, fallback: number) {
  const value = process.env[name] ?? String(fallback);
  const parsed = Number(value);
  if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < 1 || parsed >= 2_147_483_647) {
    throw new Error(`${name} must be a positive 32-bit integer`);
  }
  return parsed;
}

@Injectable()
export class AdminAuthConfig {
  readonly idleMs = positiveInteger('ADMIN_SESSION_IDLE_SECONDS', 28_800) * 1000;
  readonly maxSessionMs = positiveInteger('ADMIN_SESSION_MAX_SECONDS', 86_400) * 1000;
  readonly rememberDeviceMs = positiveInteger('ADMIN_REMEMBER_DEVICE_SECONDS', 604_800) * 1000;
  readonly maxLoginAttempts = positiveInteger('ADMIN_LOGIN_MAX_ATTEMPTS', 10);
  readonly loginWindowSeconds = positiveInteger('ADMIN_LOGIN_WINDOW_SECONDS', 60);

  constructor() {
    if (this.maxSessionMs < this.idleMs) {
      throw new Error('ADMIN_SESSION_MAX_SECONDS must be at least ADMIN_SESSION_IDLE_SECONDS');
    }
  }
}
