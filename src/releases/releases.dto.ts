import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsISO8601, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { PublicProduct } from '../catalog/catalog.dto';

export class ReleaseInput {
  @ApiProperty({ example: 'Выпуск 01' })
  @Transform(({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @ApiProperty({ type: [String], maxItems: 100, description: 'UUID товаров в порядке показа' })
  @Transform(({ value }: { value: unknown }) => Array.isArray(value)
    ? value.map((id: unknown) => typeof id === 'string' ? id.toLowerCase() : id)
    : value)
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  productIds!: string[];
}

export class ScheduleInput {
  @ApiProperty({ format: 'date-time', example: '2026-12-20T18:30:00+03:00' })
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/)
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

export class ReleasePage {
  @ApiProperty({ type: [ReleaseSummary] })
  items!: ReleaseSummary[];
  @ApiProperty()
  hasMore!: boolean;
}
