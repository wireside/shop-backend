import { randomBytes } from 'node:crypto';
import connectPgSimple from 'connect-pg-simple';
import session from 'express-session';
import type { Request } from 'express';
import type { Database } from '../database/database.module';

export const adminSessionCookie = 'shtanishkin_admin';
export const adminSessionPath = '/api/admin';
const idleMs = 8 * 60 * 60 * 1000;

declare module 'express-session' {
  interface SessionData {
    employeeId?: string;
    employeeVersion?: number;
    csrfToken: string;
    authenticatedUntil?: number;
  }
}

export function adminSession(database: Database) {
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
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: production || process.env.SESSION_SECURE === 'true',
      sameSite: 'lax',
      path: adminSessionPath,
      maxAge: idleMs,
    },
  });
}

export function csrfToken(request: Request) {
  return request.session.csrfToken ??= randomBytes(32).toString('base64url');
}

export async function establishSession(request: Request, employeeId: string, employeeVersion: number) {
  await new Promise<void>((resolve, reject) => {
    request.session.regenerate((error) => error ? reject(error) : resolve());
  });
  request.session.employeeId = employeeId;
  request.session.employeeVersion = employeeVersion;
  request.session.authenticatedUntil = Date.now() + idleMs;
  const token = csrfToken(request);
  await new Promise<void>((resolve, reject) => {
    request.session.save((error) => error ? reject(error) : resolve());
  });
  return token;
}
