import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { CsrfGuard, EmployeeGuard } from './admin.guards';
import { AuthService } from './auth.service';

@Module({
  controllers: [AuthController],
  providers: [AuthService, CsrfGuard, EmployeeGuard],
  exports: [AuthService, CsrfGuard, EmployeeGuard],
})
export class AuthModule {}
