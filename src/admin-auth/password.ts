import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const newPasswordMin = 15;
export const newPasswordMax = 256;
const cost = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummyHash = Buffer.alloc(48).toString('base64url');

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, cost, (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return 'scrypt-v1:' + Buffer.concat([salt, await derive(password, salt)]).toString('base64url');
}

export async function verifyPassword(password: string, hash?: string) {
  const [version, encoded] = hash?.split(':') ?? [];
  const decoded = Buffer.from(version === 'scrypt-v1' ? encoded ?? '' : dummyHash, 'base64url');
  const validFormat = version === 'scrypt-v1' && decoded.length === 48;
  const bytes = validFormat ? decoded : Buffer.from(dummyHash, 'base64url');
  const key = await derive(password, bytes.subarray(0, 16));
  return timingSafeEqual(key, bytes.subarray(16)) && validFormat;
}
