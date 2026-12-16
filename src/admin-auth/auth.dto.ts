import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { trimText } from '../validation/input';
import { adminPermissions, employeeRoles, type AdminPermission, type EmployeeRole } from './access';
import { newPasswordMax } from './password';

@ApiSchema({ additionalProperties: false })
export class LoginBody {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trimText)
  @IsString({ message: 'Введите корректный адрес электронной почты.' })
  @IsEmail({}, { message: 'Введите корректный адрес электронной почты.' })
  @MaxLength(254, { message: 'Адрес электронной почты должен содержать не более $constraint1 символов.' })
  email!: string;

  @ApiProperty({ format: 'password', writeOnly: true, minLength: 1, maxLength: newPasswordMax })
  @IsString({ message: 'Введите пароль.' })
  @MinLength(1, { message: 'Введите пароль.' })
  @MaxLength(newPasswordMax, { message: 'Пароль должен содержать не более $constraint1 символов.' })
  password!: string;

  @ApiPropertyOptional({ default: false, description: 'Запомнить этот браузер для восстановления сессии' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean({ message: 'Укажите, нужно ли запомнить это устройство.' })
  rememberDevice?: boolean;
}

export class EmployeeEmail {
  @ApiProperty({ format: 'email' })
  email!: string;
}

export class Employee extends EmployeeEmail {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: employeeRoles })
  role!: EmployeeRole;

  @ApiProperty({ enum: adminPermissions, isArray: true, description: 'Действующие права сотрудника' })
  permissions!: AdminPermission[];
}

export class SessionResponse {
  @ApiProperty({ type: Employee, nullable: true })
  employee!: Employee | null;

  @ApiProperty()
  csrfToken!: string;

  @ApiProperty({ description: 'Для этого браузера доступен запрос восстановления сессии' })
  canRestore!: boolean;
}
