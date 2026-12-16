import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AccessGuard, CsrfGuard, EmployeeGuard } from './admin.guards';
import { AuthService } from './auth.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  controllers: [AuthController, StaffController],
  providers: [AuthService, CsrfGuard, EmployeeGuard, AccessGuard, StaffService],
  exports: [AuthService, CsrfGuard, EmployeeGuard, AccessGuard],
})
export class AuthModule {}
