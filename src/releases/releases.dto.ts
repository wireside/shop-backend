import { PageInfo } from '../pagination/pagination.dto';
import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsISO8601, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { PublicProduct } from '../catalog/catalog.dto';
import { nullCharacterError, textWithoutNull, trimText } from '../validation/input';

const scheduledAtPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

@ApiSchema({ additionalProperties: false })
export class ReleaseInput {
  @ApiProperty({ example: 'Выпуск 01', minLength: 1, maxLength: 120, pattern: textWithoutNull.source })
  @Transform(trimText)
  @IsString({ message: 'Введите название выпуска.' })
  @MinLength(1, { message: 'Введите название выпуска.' })
  @MaxLength(120, { message: 'Название выпуска должно содержать не более $constraint1 символов.' })
  @Matches(textWithoutNull, nullCharacterError('Название выпуска'))
  title!: string;

  @ApiProperty({
    type: 'array', items: { type: 'string', format: 'uuid' }, maxItems: 100, uniqueItems: true,
    description: 'Уникальные UUID v4 товаров в порядке показа',
  })
  @Transform(({ value }: { value: unknown }) => Array.isArray(value)
    ? value.map((id: unknown) => typeof id === 'string' ? id.toLowerCase() : id)
    : value)
  @IsArray({ message: 'Передайте товары выпуска списком.' })
  @ArrayMaxSize(100, { message: 'В выпуск можно добавить не более $constraint1 товаров.' })
  @ArrayUnique({ message: 'Удалите повторяющиеся товары из выпуска.' })
  @IsUUID('4', { each: true, message: 'Укажите корректные идентификаторы товаров.' })
  productIds!: string[];
}

@ApiSchema({ additionalProperties: false })
export class ScheduleInput {
  @ApiProperty({
    pattern: scheduledAtPattern.source, example: '2026-12-20T18:30:00+03:00',
    description: 'Дата ISO 8601 с обязательным смещением UTC или Z. Секунды необязательны.',
  })
  @IsString({ message: 'Укажите дату и время публикации.' })
  @IsISO8601({ strict: true, strictSeparator: true }, { message: 'Укажите корректную дату и время публикации со смещением UTC.' })
  @Matches(scheduledAtPattern, { message: 'Укажите дату и время публикации со смещением UTC.' })
  scheduledAt!: string;
}

export class ReleaseSummary {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  title!: string;
  @ApiProperty({ enum: ['draft', 'scheduled', 'published'] })
  status!: 'draft' | 'scheduled' | 'published';
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: Date | null;
  @ApiProperty()
  productCount!: number;
}

export class ReleasePreview extends ReleaseSummary {
  @ApiProperty({ type: [PublicProduct] })
  products!: PublicProduct[];
}

export class ReleasePage extends PageInfo {
  @ApiProperty({ type: [ReleaseSummary] })
  items!: ReleaseSummary[];
}
