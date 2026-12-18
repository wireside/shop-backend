import { sql } from 'drizzle-orm';
import { products, productVariants, releases } from '../database/schema';
import type { PublicVariant, VariantInput } from './catalog.dto';

export const productFields = {
  id: products.id,
  slug: products.slug,
  name: products.name,
  description: products.description,
  imageUrl: products.imageUrl,
  imageUrls: products.imageUrls,
  priceKopecks: products.priceKopecks,
};

export const publicVariants = sql<PublicVariant[]>`COALESCE((
  SELECT jsonb_agg(jsonb_build_object('size', ${productVariants.size}, 'available', ${productVariants.stock} > 0, 'stock', ${productVariants.stock})
                   ORDER BY ${productVariants.position})
  FROM ${productVariants} WHERE ${productVariants.productId} = ${products.id}
), '[]'::jsonb)`;

export const publicProductFields = {
  ...productFields,
  releaseId: releases.id,
  releaseTitle: releases.title,
  variants: publicVariants,
};

export const adminProductFields = {
  ...productFields,
  categoryId: products.categoryId,
  archived: products.archived,
  version: products.version,
  releaseId: releases.id,
  releaseStatus: releases.status,
  variants: sql<VariantInput[]>`COALESCE((
    SELECT jsonb_agg(jsonb_build_object('sku', ${productVariants.sku}, 'size', ${productVariants.size},
                                      'stock', ${productVariants.stock}) ORDER BY ${productVariants.position})
    FROM ${productVariants} WHERE ${productVariants.productId} = ${products.id}
  ), '[]'::jsonb)`,
};
