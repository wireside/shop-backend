import { Module } from '@nestjs/common';
import { AdminAuthConfig } from './auth-config';
import { AdminDevicesController } from './admin-devices.controller';
import { AuthController } from './auth.controller';
import { AccessGuard, CsrfGuard, EmployeeGuard } from './admin.guards';
import { AuthService } from './auth.service';
import { AdminDevicesService } from './admin-devices.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

@Module({
  controllers: [AuthController, AdminDevicesController, StaffController],
  providers: [AdminAuthConfig, AuthService, AdminDevicesService, CsrfGuard, EmployeeGuard, AccessGuard, StaffService],
  exports: [AdminAuthConfig, AuthService, CsrfGuard, EmployeeGuard, AccessGuard],
})
export class AuthModule {}
