import { ApiProperty, ApiPropertyOptional, ApiSchema, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsString, IsUrl, IsUUID, Matches,
  Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested,
} from 'class-validator';
import { PageInfo, PageQuery } from '../pagination/pagination.dto';
import { nullCharacterError, textWithoutNull, trimText } from '../validation/input';

export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const maxProductImages = 8;
const productImageUrlOptions = {
  protocols: ['https'], require_protocol: true, disallow_auth: true, allow_protocol_relative_urls: false,
};
const skuPattern = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;
const upper = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim().toUpperCase() : value;
const invalidSlug = { message: 'Укажите адрес товара строчными латинскими буквами, цифрами и одиночными дефисами.' };

@ApiSchema({ additionalProperties: false })
export class VariantInput {
  @ApiProperty({
    example: 'WIDE-30',
    description: 'От 1 до 64 символов A–Z, 0–9, точки, подчёркивания или дефиса после нормализации к верхнему регистру',
  })
  @Transform(upper)
  @IsString({ message: 'Введите артикул.' })
  @Matches(skuPattern, { message: 'Артикул должен начинаться с латинской буквы или цифры и содержать не более 64 символов. Допустимы точки, подчёркивания и дефисы.' })
  sku!: string;

  @ApiProperty({ example: 'W30', minLength: 1, maxLength: 24, pattern: textWithoutNull.source })
  @Transform(upper)
  @IsString({ message: 'Укажите размер.' })
  @MinLength(1, { message: 'Укажите размер.' })
  @MaxLength(24, { message: 'Размер должен содержать не более $constraint1 символов.' })
  @Matches(textWithoutNull, nullCharacterError('Размер'))
  size!: string;

  @ApiProperty({ type: 'integer', minimum: 0, maximum: 1_000_000 })
  @IsInt({ message: 'Укажите остаток целым числом.' })
  @Min(0, { message: 'Остаток должен быть не меньше $constraint1.' })
  @Max(1_000_000, { message: 'Остаток должен быть не больше $constraint1.' })
  stock!: number;
}

@ApiSchema({ additionalProperties: false })
export class ProductCategoryInput {
  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'ID категории или null для снятия категории' })
  @ValidateIf((_object, value) => value !== null)
  @IsUUID('4', { message: 'Выберите корректную категорию товара.' })
  categoryId!: string | null;
}

@ApiSchema({ additionalProperties: false })
export class ProductInput extends PartialType(ProductCategoryInput) {
  @ApiProperty({ example: 'wide-indigo', minLength: 1, maxLength: 100, pattern: slugPattern.source })
  @IsString(invalidSlug)
  @MaxLength(100, { message: 'Адрес товара должен содержать не более $constraint1 символов.' })
  @Matches(slugPattern, invalidSlug)
  slug!: string;

  @ApiProperty({ example: 'Wide Indigo', minLength: 1, maxLength: 120, pattern: textWithoutNull.source })
  @Transform(trimText)
  @IsString({ message: 'Введите название товара.' })
  @MinLength(1, { message: 'Введите название товара.' })
  @MaxLength(120, { message: 'Название товара должно содержать не более $constraint1 символов.' })
  @Matches(textWithoutNull, nullCharacterError('Название товара'))
  name!: string;

  @ApiProperty({ maxLength: 5000, pattern: textWithoutNull.source })
  @Transform(trimText)
  @IsString({ message: 'Описание товара должно быть текстом.' })
  @MaxLength(5000, { message: 'Описание товара должно содержать не более $constraint1 символов.' })
  @Matches(textWithoutNull, nullCharacterError('Описание товара'))
  description!: string;

  @ApiPropertyOptional({
    nullable: true, type: String, format: 'uri', maxLength: 2048, example: 'https://cdn.example.com/jeans.jpg',
    description: 'Одиночная HTTPS-ссылка. Если передан imageUrls, используется массив.',
  })
  @ValidateIf((_object, value) => value !== null && value !== undefined)
  @IsString({ message: 'Укажите HTTPS-ссылку на фото.' })
  @MaxLength(2048, { message: 'Ссылка на фото должна содержать не более $constraint1 символов.' })
  @Matches(textWithoutNull, nullCharacterError('Ссылка на фото'))
  @IsUrl(
    productImageUrlOptions,
    { message: 'Укажите HTTPS-ссылку на фото без логина и пароля.' },
  )
  imageUrl?: string | null;

  @ApiPropertyOptional({
    type: 'array', maxItems: maxProductImages, uniqueItems: true,
    items: { type: 'string', format: 'uri', maxLength: 2048, pattern: textWithoutNull.source },
    description: 'HTTPS-ссылки в порядке показа. Первая служит обложкой. Пустой список очищает фотографии.',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray({ message: 'Передайте фотографии списком HTTPS-ссылок.' })
  @ArrayMaxSize(maxProductImages, { message: 'Можно добавить не более $constraint1 фотографий.' })
  @ArrayUnique({ message: 'Ссылки на фотографии должны быть уникальными.' })
  @MaxLength(2048, { each: true, message: 'Каждая ссылка на фото должна содержать не более $constraint1 символов.' })
  @Matches(textWithoutNull, { each: true, ...nullCharacterError('Ссылка на фото') })
  @IsUrl(productImageUrlOptions, { each: true, message: 'Укажите HTTPS-ссылки на фото без логина и пароля.' })
  imageUrls?: string[];

  @ApiProperty({ type: 'integer', example: 890000, description: 'Цена в копейках', minimum: 1, maximum: 100_000_000 })
  @IsInt({ message: 'Укажите цену целым числом копеек.' })
  @Min(1, { message: 'Цена должна быть не меньше одной копейки.' })
  @Max(100_000_000, { message: 'Цена должна быть не больше 1 000 000 рублей.' })
  priceKopecks!: number;

  @ApiProperty({
    type: [VariantInput], minItems: 1, maxItems: 30, description: 'Плоский массив вариантов с уникальными размерами и артикулами',
  })
  @IsArray({ message: 'Передайте варианты товара списком.' })
  @ArrayMinSize(1, { message: 'Добавьте хотя бы один вариант товара.' })
  @ArrayMaxSize(30, { message: 'Можно добавить не более $constraint1 вариантов товара.' })
  @IsObject({ each: true, message: 'Укажите артикул, размер и остаток для каждого варианта товара.' })
  @ValidateNested({ each: true, message: 'Проверьте данные вариантов товара.' })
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
  @ApiProperty({
    type: 'array', items: { type: 'string', format: 'uri' },
    description: 'Фотографии в порядке показа, первая служит обложкой', maxItems: maxProductImages,
  })
  imageUrls!: string[];
  @ApiProperty({ description: 'Цена в копейках' })
  priceKopecks!: number;
}

export class PublicVariant {
  @ApiProperty()
  size!: string;
  @ApiProperty()
  available!: boolean;
  @ApiProperty({ type: 'integer', minimum: 0, description: 'Текущий остаток размера в штуках' })
  stock!: number;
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
  @ApiProperty()
  archived!: boolean;
  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  categoryId!: string | null;

  @ApiProperty({ type: [VariantInput] })
  variants!: VariantInput[];
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  releaseId!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ['draft', 'scheduled', 'published'] })
  releaseStatus!: 'draft' | 'scheduled' | 'published' | null;
}

export class AdminProductQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['active', 'draft', 'archive'], default: 'active' })
  @IsIn(['active', 'draft', 'archive'], { message: 'Укажите список активных или архивных товаров.' })
  view: 'active' | 'draft' | 'archive' = 'active';

  @ApiPropertyOptional({ maxLength: 100, description: 'Поиск по названию, адресу и артикулу' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsString({ message: 'Введите строку поиска.' })
  @Matches(textWithoutNull, nullCharacterError('Поиск'))
  @MaxLength(100, { message: 'Введите до 100 символов.' })
  search?: string;

  @ApiPropertyOptional({ type: String, description: 'Для подбора товаров укажите new или UUID редактируемого выпуска' })
  @ValidateIf((_object, value) => value !== undefined && value !== 'new')
  @IsUUID('4', { message: 'Укажите new или идентификатор выпуска.' })
  forRelease?: string;
}

@ApiSchema({ additionalProperties: false })
export class UpdateProductInput extends ProductInput {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, description: 'Версия при открытии карточки для защиты от перезаписи' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt({ message: 'Укажите целую версию товара.' })
  @Min(1, { message: 'Проверьте версию товара.' })
  version?: number;
}

@ApiSchema({ additionalProperties: false })
export class ArchiveProductInput {
  @ApiProperty()
  @IsBoolean({ message: 'Укажите, нужно ли отправить товар в архив.' })
  archived!: boolean;
}

export class CatalogQuery extends PageQuery {
  @ApiPropertyOptional({
    type: [String], maxItems: 24, uniqueItems: true, description: 'До 24 ID товаров для проверки корзины. Принимаются через запятую или отдельными параметрами ids.',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @Transform(({ value }) => typeof value === 'string' ? value.split(',') : value)
  @IsArray({ message: 'Передайте список товаров.' })
  @ArrayMaxSize(24, { message: 'За один запрос можно проверить до 24 товаров.' })
  @ArrayUnique({ message: 'Товары в запросе не должны повторяться.' })
  @IsUUID('4', { each: true, message: 'Укажите корректные идентификаторы товаров.' })
  ids?: string[];

  @ApiPropertyOptional({
    maxLength: 100, pattern: slugPattern.source, example: 'jeans', description: 'Адрес категории',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @MaxLength(100, { message: 'Адрес категории должен содержать не более $constraint1 символов.' })
  @Matches(slugPattern, { message: 'Укажите корректный адрес категории.' })
  category?: string;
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
  @IsString(invalidSlug)
  @MaxLength(100, { message: 'Адрес товара должен содержать не более $constraint1 символов.' })
  @Matches(slugPattern, invalidSlug)
  slug!: string;
}
