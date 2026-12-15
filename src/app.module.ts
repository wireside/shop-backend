import { Module } from '@nestjs/common';
import { AuthModule } from './admin-auth/auth.module';
import { CatalogModule } from './catalog/catalog.module';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { ObservabilityModule } from './observability/metrics';
import { ReleasesController } from './releases/releases.controller';
import { ReleasesModule } from './releases/releases.module';

@Module({
  controllers: [ReleasesController],
  imports: [DatabaseModule, ObservabilityModule, HealthModule, AuthModule, CatalogModule, ReleasesModule],
})
export class AppModule {}
