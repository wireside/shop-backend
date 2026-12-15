import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsString, IsUrl, Matches,
  Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const upper = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value;

export class VariantInput {
  @ApiProperty({ example: 'WIDE-30' })
  @Transform(upper)
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9._-]{0,63}$/)
  sku!: string;

  @ApiProperty({ example: 'W30' })
  @Transform(upper)
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  size!: string;

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  stock!: number;
}

export class ProductInput {
  @ApiProperty({ example: 'wide-indigo' })
  @IsString()
  @MaxLength(100)
  @Matches(slugPattern)
  slug!: string;

  @ApiProperty({ example: 'Wide Indigo' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  description!: string;

  @ApiPropertyOptional({ nullable: true, type: String, example: 'https://cdn.example.com/jeans.jpg' })
  @ValidateIf((_object, value) => value !== null && value !== undefined)
  @IsString()
  @MaxLength(2048)
  @IsUrl({ protocols: ['https'], require_protocol: true, disallow_auth: true, allow_protocol_relative_urls: false })
  imageUrl?: string | null;

  @ApiProperty({ example: 890000, description: 'Цена в копейках', minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  priceKopecks!: number;

  @ApiProperty({ type: [VariantInput], minItems: 1, maxItems: 30 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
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
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 10000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;

  @ApiPropertyOptional({ default: 24, minimum: 1, maximum: 100 })
  @Type(() => Number)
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
  @ApiProperty()
  @MaxLength(100)
  @Matches(slugPattern)
  slug!: string;
}

export function pageResult<T>(rows: T[], limit: number) {
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}
