import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { Request, RequestHandler } from 'express';
import type { Metrics } from './metrics';

export function requestLog(metrics: Metrics): RequestHandler {
  const logger = new Logger('HTTP');
  return (request: Request & { requestId?: string }, response, next) => {
    const requestId = randomUUID();
    const startedAt = process.hrtime.bigint();
    request.requestId = requestId;
    response.setHeader('X-Request-Id', requestId);

    response.once('close', () => {
      const status = response.writableFinished ? response.statusCode : 499;
      const duration = Number(process.hrtime.bigint() - startedAt) / 1e9;
      const route = typeof request.route?.path === 'string' ? request.route.path : 'unmatched';
      const method = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(request.method)
        ? request.method : 'OTHER';
      metrics.http.observe({ method, route, status: String(status) }, duration);
      const payload = { event: 'http.request', requestId, method, route, status, durationMs: Math.round(duration * 1000) };
      if (status >= 500) logger.error(payload);
      else if (status >= 400) logger.warn(payload);
      else logger.log(payload);
    });

    next();
  };
}
