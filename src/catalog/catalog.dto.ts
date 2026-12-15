import { ApiProperty, ApiPropertyOptional, ApiSchema } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsObject, IsString, IsUrl, Matches,
  Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { nullCharacterError, textWithoutNull, trimText } from '../validation/input';

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const skuPattern = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;
const parseDecimal = ({ value }: { value: unknown }) =>
  typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
const upper = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value;

@ApiSchema({ additionalProperties: false })
export class VariantInput {
  @ApiProperty({
    example: 'WIDE-30',
    description: 'От 1 до 64 символов A–Z, 0–9, точки, подчёркивания или дефиса после нормализации к верхнему регистру',
  })
  @Transform(upper)
  @IsString()
  @Matches(skuPattern)
  sku!: string;

  @ApiProperty({ example: 'W30', minLength: 1, maxLength: 24, pattern: textWithoutNull.source })
  @Transform(upper)
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  @Matches(textWithoutNull, nullCharacterError)
  size!: string;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 1_000_000 })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  stock!: number;
}

@ApiSchema({ additionalProperties: false })
export class ProductInput {
  @ApiProperty({ example: 'wide-indigo', minLength: 1, maxLength: 100, pattern: slugPattern.source })
  @IsString()
  @MaxLength(100)
  @Matches(slugPattern)
  slug!: string;

  @ApiProperty({ example: 'Wide Indigo', minLength: 1, maxLength: 120, pattern: textWithoutNull.source })
  @Transform(trimText)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Matches(textWithoutNull, nullCharacterError)
  name!: string;

  @ApiProperty({ maxLength: 5000, pattern: textWithoutNull.source })
  @Transform(trimText)
  @IsString()
  @MaxLength(5000)
  @Matches(textWithoutNull, nullCharacterError)
  description!: string;

  @ApiPropertyOptional({
    nullable: true, type: String, format: 'uri', maxLength: 2048, example: 'https://cdn.example.com/jeans.jpg',
    description: 'HTTPS-ссылка без учётных данных',
  })
  @ValidateIf((_object, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(2048)
  @Matches(textWithoutNull, nullCharacterError)
  @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true, allow_protocol_relative_urls: false })
  imageUrl?: string | null;

  @ApiProperty({ type: 'integer', example: 890000, description: 'Цена в копейках', minimum: 1, maximum: 100_000_000 })
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  priceKopecks!: number;

  @ApiProperty({
    type: [VariantInput], minItems: 1, maxItems: 30, description: 'Плоский массив вариантов с уникальными размерами и артикулами',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => VariantInput)
  variants!: VariantInput[];
}

export class ProductFields {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty()
  slug!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty()
  description!: string;
  @ApiProperty({ nullable: true, type: String })
  imageUrl!: string | null;
  @ApiProperty({ description: 'Цена в копейках' })
  priceKopecks!: number;
}

export class PublicVariant {
  @ApiProperty()
  size!: string;
  @ApiProperty()
  available!: boolean;
}

export class PublicProduct extends ProductFields {
  @ApiProperty({ type: [PublicVariant] })
  variants!: PublicVariant[];
  @ApiProperty({ format: 'uuid' })
  releaseId!: string;
  @ApiProperty()
  releaseTitle!: string;
}

export class AdminProduct extends ProductFields {
  @ApiProperty({ type: [VariantInput] })
  variants!: VariantInput[];
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  releaseId!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['draft', 'scheduled', 'published'] })
  releaseStatus!: 'draft' | 'scheduled' | 'published' | null;
}

export class PageQuery {
  @ApiPropertyOptional({
    type: 'integer', default: 1, minimum: 1, maximum: 10000, description: 'Номер страницы, целое число в десятичной записи',
  })
  @Transform(parseDecimal)
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;

  @ApiPropertyOptional({
    type: 'integer', default: 24, minimum: 1, maximum: 100, description: 'Размер страницы, целое число в десятичной записи',
  })
  @Transform(parseDecimal)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 24;
}

class PageInfo {
  @ApiProperty()
  hasMore!: boolean;
}

export class PublicProductPage extends PageInfo {
  @ApiProperty({ type: [PublicProduct] })
  items!: PublicProduct[];
}

export class AdminProductPage extends PageInfo {
  @ApiProperty({ type: [AdminProduct] })
  items!: AdminProduct[];
}

export class SlugParam {
  @ApiProperty({ minLength: 1, maxLength: 100, pattern: slugPattern.source })
  @IsString()
  @MaxLength(100)
  @Matches(slugPattern)
  slug!: string;
}

export function pageResult<T>(rows: T[], limit: number) {
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}
