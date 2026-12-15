export function redisOptions() {
  const host = process.env.REDIS_HOST;
  if (!host) return undefined;

  const port = Number(process.env.REDIS_PORT ?? '6380');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('REDIS_PORT must be an integer between 1 and 65535');
  }

  return { socket: { host, port }, password: process.env.REDIS_PASSWORD };
}
