import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BadRequestResponse {
  @ApiProperty({ type: 'integer', enum: [400] })
  statusCode!: 400;

  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
    description: 'Сообщение об ошибке или список ошибок валидации на русском языке',
    example: ['Введите корректный адрес электронной почты.'],
  })
  message!: string | string[];

  @ApiPropertyOptional({ example: 'Bad Request' })
  error?: string;
}
