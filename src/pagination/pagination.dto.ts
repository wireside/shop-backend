import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

const parseDecimal = ({ value }: { value: unknown }) =>
  typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;

export class PageQuery {
  @ApiPropertyOptional({
    type: 'integer', default: 1, minimum: 1, maximum: 10000, description: 'Номер страницы, целое число в десятичной записи',
  })
  @Transform(parseDecimal)
  @IsInt({ message: 'Укажите номер страницы десятичным целым числом.' })
  @Min(1, { message: 'Номер страницы должен быть не меньше $constraint1.' })
  @Max(10000, { message: 'Номер страницы должен быть не больше $constraint1.' })
  page = 1;

  @ApiPropertyOptional({
    type: 'integer', default: 24, minimum: 1, maximum: 100, description: 'Размер страницы, целое число в десятичной записи',
  })
  @Transform(parseDecimal)
  @IsInt({ message: 'Укажите размер страницы десятичным целым числом.' })
  @Min(1, { message: 'На странице должна быть хотя бы одна запись.' })
  @Max(100, { message: 'На странице должно быть не более $constraint1 записей.' })
  limit = 24;
}

export class PageInfo {
  @ApiProperty({ type: 'integer', minimum: 1, description: 'Номер запрошенной страницы' })
  page!: number;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 100, description: 'Размер страницы' })
  limit!: number;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'Число записей после фильтрации' })
  total!: number;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'Количество страниц. Для пустого списка — 0' })
  totalPages!: number;

  @ApiProperty()
  hasMore!: boolean;
}
