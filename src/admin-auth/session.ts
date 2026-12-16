import { randomBytes } from 'node:crypto';
import connectPgSimple from 'connect-pg-simple';
import session from 'express-session';
import type { Request, Response } from 'express';
import type { Database } from '../database/database.module';
import type { AdminAuthConfig } from './auth-config';

export const adminSessionCookie = 'shtanishkin_admin';
export const adminSessionPath = '/api/admin';
export const rememberedDeviceCookie = 'shtanishkin_admin_device';

declare module 'express-session' {
  interface SessionData {
    employeeId?: string;
    employeeVersion?: number;
    csrfToken: string;
    authenticatedUntil?: number; // Absolute deadline on sessions issued by older versions.
    rememberedDeviceId?: string;
  }
}

function adminCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || process.env.SESSION_SECURE === 'true',
    sameSite: 'lax' as const,
    path: adminSessionPath,
  };
}

export function adminSession(database: Database, config: AdminAuthConfig) {
  const production = process.env.NODE_ENV === 'production';
  const configuredSecret = process.env.SESSION_SECRET;
  if ((production || configuredSecret) && (configuredSecret?.length ?? 0) < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters');
  }
  const Store = connectPgSimple(session);
  return session({
    name: adminSessionCookie,
    secret: configuredSecret ?? randomBytes(32).toString('hex'),
    store: new Store({ pool: database.pool, tableName: 'admin_sessions', pruneSessionInterval: false }),
    resave: false,
    rolling: true,
    saveUninitialized: false,
    cookie: { ...adminCookieOptions(), maxAge: config.sessionMs },
  });
}

export function csrfToken(request: Request) {
  return request.session.csrfToken ??= randomBytes(32).toString('base64url');
}

export function readDeviceCookie(request: Request) {
  const value = request.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(rememberedDeviceCookie + '='))
    ?.slice(rememberedDeviceCookie.length + 1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

export function writeDeviceCookie(response: Response, token: string, expires: Date) {
  response.cookie(rememberedDeviceCookie, token, { ...adminCookieOptions(), expires });
}

export function clearDeviceCookie(response: Response) {
  response.clearCookie(rememberedDeviceCookie, adminCookieOptions());
}

export async function establishSession(
  request: Request,
  employeeId: string,
  employeeVersion: number,
  rememberedDeviceId?: string,
) {
  await new Promise<void>((resolve, reject) => {
    request.session.regenerate((error) => error ? reject(error) : resolve());
  });
  request.session.employeeId = employeeId;
  request.session.employeeVersion = employeeVersion;
  request.session.rememberedDeviceId = rememberedDeviceId;
  const token = csrfToken(request);
  await new Promise<void>((resolve, reject) => {
    request.session.save((error) => error ? reject(error) : resolve());
  });
  return token;
}

export async function destroySession(request: Request, response: Response) {
  await new Promise<void>((resolve, reject) => {
    request.session.destroy((error) => error ? reject(error) : resolve());
  });
  response.clearCookie(adminSessionCookie, adminCookieOptions());
}
