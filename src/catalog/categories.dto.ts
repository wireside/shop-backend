import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { nullCharacterError, textWithoutNull, trimText } from '../validation/input';
import { slugPattern } from './catalog.dto';

@ApiSchema({ additionalProperties: false })
export class CategoryInput {
  @ApiProperty({ minLength: 1, maxLength: 80, pattern: textWithoutNull.source, example: 'Джинсы' })
  @Transform(trimText)
  @IsString({ message: 'Введите название категории.' })
  @MinLength(1, { message: 'Введите название категории.' })
  @MaxLength(80, { message: 'Название категории должно содержать не более $constraint1 символов.' })
  @Matches(textWithoutNull, nullCharacterError('Название категории'))
  name!: string;

  @ApiProperty({ minLength: 1, maxLength: 100, pattern: slugPattern.source, example: 'jeans' })
  @Transform(trimText)
  @MaxLength(100, { message: 'Адрес категории должен содержать не более $constraint1 символов.' })
  @Matches(slugPattern, { message: 'Укажите адрес категории строчными латинскими буквами, цифрами и одиночными дефисами.' })
  slug!: string;
}

export class Category extends CategoryInput {
  @ApiProperty({ format: 'uuid' })
  id!: string;
}
