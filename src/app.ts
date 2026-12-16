import 'reflect-metadata';
import { ConsoleLogger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { RequestHandler } from 'express';
import { AdminAuthConfig } from './admin-auth/auth-config';
import { adminSession, adminSessionCookie, rememberedDeviceCookie } from './admin-auth/session';
import { AppModule } from './app.module';
import { Database } from './database/database.module';
import { Metrics } from './observability/metrics';
import { requestLog } from './observability/request-log';
import { HttpErrors } from './observability/http-errors';
import { invalidInput } from './validation/validation-exception';

export async function createApp(openApiEnabled: boolean) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new ConsoleLogger({ json: true }),
  });

  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);
  app.use(requestLog(app.get(Metrics)));
  const adminCacheControl: RequestHandler = (_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  };
  app.use('/api/admin', adminCacheControl, adminSession(app.get(Database), app.get(AdminAuthConfig)));
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new HttpErrors(app.getHttpAdapter()));
  app.useGlobalPipes(new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    dismissDefaultMessages: true,
    exceptionFactory: invalidInput,
    validationError: { target: false, value: false },
  }));

  if (openApiEnabled) {
    const config = new DocumentBuilder()
      .setTitle('Shtanishkin API')
      .setDescription('Витрина и админка Shtanishkin. Перед входом получите токен через GET /api/admin/auth/session.')
      .setVersion('0.2')
      .addCookieAuth(adminSessionCookie, { type: 'apiKey' }, adminSessionCookie)
      .addCookieAuth(rememberedDeviceCookie, { type: 'apiKey' }, rememberedDeviceCookie)
      .build();

    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, config), {
      jsonDocumentUrl: 'api/openapi.json',
      raw: ['json'],
    });
  }

  return app;
}
