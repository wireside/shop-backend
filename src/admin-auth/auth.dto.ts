import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { trimText } from '../validation/input';

@ApiSchema({ additionalProperties: false })
export class LoginBody {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @Transform(trimText)
  @IsString({ message: 'Введите корректный адрес электронной почты.' })
  @IsEmail({}, { message: 'Введите корректный адрес электронной почты.' })
  @MaxLength(254, { message: 'Адрес электронной почты должен содержать не более $constraint1 символов.' })
  email!: string;

  @ApiProperty({ format: 'password', writeOnly: true, minLength: 1, maxLength: 256 })
  @IsString({ message: 'Введите пароль.' })
  @MinLength(1, { message: 'Введите пароль.' })
  @MaxLength(256, { message: 'Пароль должен содержать не более $constraint1 символов.' })
  password!: string;
}

export class Employee {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'email' })
  email!: string;
}

export class SessionResponse {
  @ApiProperty({ type: Employee, nullable: true })
  employee!: Employee | null;

  @ApiProperty()
  csrfToken!: string;
}
