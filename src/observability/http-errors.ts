import { ArgumentsHost, Catch, HttpException, InternalServerErrorException, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { postgresErrorCode } from '../database/database-error';

@Catch()
export class HttpErrors extends BaseExceptionFilter {
  private readonly logger = new Logger(HttpErrors.name);

  override catch(error: unknown, host: ArgumentsHost) {
    if (error instanceof HttpException) {
      super.catch(error, host);
      return;
    }
    const { requestId } = host.switchToHttp().getRequest<{ requestId: string }>();
    this.logger.error({
      event: 'http.unexpected_error',
      requestId,
      code: postgresErrorCode(error),
    });
    super.catch(new InternalServerErrorException(), host);
  }
}
