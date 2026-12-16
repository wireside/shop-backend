import { Module } from '@nestjs/common';
import { AdminAuthConfig } from './auth-config';
import { AuthController } from './auth.controller';
import { AccessGuard, CsrfGuard, EmployeeGuard } from './admin.guards';
import { AuthService } from './auth.service';
import { RememberedDevicesService } from './remembered-devices.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  controllers: [AuthController, StaffController],
  providers: [AdminAuthConfig, AuthService, RememberedDevicesService, CsrfGuard, EmployeeGuard, AccessGuard, StaffService],
  exports: [AdminAuthConfig, AuthService, CsrfGuard, EmployeeGuard, AccessGuard],
})
export class AuthModule {}
