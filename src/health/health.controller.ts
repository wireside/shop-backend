import { Controller, Get, Header, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';

import { Database } from '../database/database.module';
import { catalogRevision } from '../database/schema';

class HealthResponse {
  @ApiProperty({ enum: ['ok'] })
  status!: 'ok';
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly database: Database) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Check whether the API process is responding' })
  @ApiOkResponse({ type: HealthResponse })
  getHealth(): HealthResponse {
    return { status: 'ok' };
  }

  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Check PostgreSQL and catalog schema readiness' })
  @ApiOkResponse({ type: HealthResponse })
  @ApiServiceUnavailableResponse({ description: 'PostgreSQL or schema is unavailable' })
  async ready(): Promise<HealthResponse> {
    try {
      await this.database.db.select({ revision: catalogRevision.revision }).from(catalogRevision).limit(1);
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException('PostgreSQL is not ready');
    }
  }
}
