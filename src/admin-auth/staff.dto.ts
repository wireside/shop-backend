import { ApiProperty, ApiPropertyOptional, ApiSchema, OmitType } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { staffPermissions, staffRoles, type StaffPermission, type StaffRole } from './access';
import { Employee, LoginBody } from './auth.dto';
import { newPasswordMax, newPasswordMin } from './password';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

@ApiSchema({ additionalProperties: false })
export class InviteEmployeeBody extends OmitType(LoginBody, ['password', 'rememberDevice'] as const) {
  @ApiProperty({ enum: staffRoles })
  @IsIn(staffRoles, { message: 'Выберите роль сотрудника или администратора.' })
  role!: StaffRole;
}

@ApiSchema({ additionalProperties: false })
export class UpdateEmployeeBody {
  @ApiProperty({ enum: staffRoles })
  @IsIn(staffRoles, { message: 'Выберите роль сотрудника или администратора.' })
  role!: StaffRole;

  @ApiProperty({ enum: staffPermissions, isArray: true, uniqueItems: true, maxItems: staffPermissions.length })
  @IsArray({ message: 'Права должны быть переданы списком.' })
  @ArrayMaxSize(staffPermissions.length, { message: 'В списке прав слишком много значений.' })
  @ArrayUnique({ message: 'Уберите повторяющиеся права.' })
  @IsIn(staffPermissions, { each: true, message: 'Выберите доступные права сотрудника.' })
  permissions!: StaffPermission[];

  @ApiProperty()
  @IsBoolean({ message: 'Укажите, активна ли учётная запись.' })
  active!: boolean;

  @ApiPropertyOptional({ default: true, description: 'Завершить сессии на всех устройствах при изменении роли или прав' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean({ message: 'Укажите, нужно ли завершить действующие сессии.' })
  revokeSessions?: boolean;
}

@ApiSchema({ additionalProperties: false })
export class AcceptInvitationBody {
  @ApiProperty({ pattern: tokenPattern.source, writeOnly: true })
  @IsString({ message: 'Откройте полную ссылку из приглашения.' })
  @Matches(tokenPattern, { message: 'Откройте полную ссылку из приглашения.' })
  token!: string;

  @ApiProperty({ format: 'password', writeOnly: true, minLength: newPasswordMin, maxLength: newPasswordMax })
  @IsString({ message: 'Введите пароль.' })
  @MinLength(newPasswordMin, { message: 'Пароль должен содержать не менее $constraint1 символов.' })
  @MaxLength(newPasswordMax, { message: 'Пароль должен содержать не более $constraint1 символов.' })
  password!: string;
}

export class StaffMember extends Employee {
  @ApiProperty()
  active!: boolean;
}

export class StaffPage {
  @ApiProperty({ type: [StaffMember] })
  items!: StaffMember[];

  @ApiProperty()
  hasMore!: boolean;
}

export class Invitation {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'email' })
  email!: string;

  @ApiProperty({ enum: staffRoles })
  role!: StaffRole;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt!: Date;
}

export class InvitationPage {
  @ApiProperty({ type: [Invitation] })
  items!: Invitation[];

  @ApiProperty()
  hasMore!: boolean;
}

export class CreatedInvitation extends Invitation {
  @ApiProperty({ description: 'Одноразовый токен для фрагмента ссылки, возвращается при создании' })
  token!: string;
}
