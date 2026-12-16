-- Up Migration
ALTER TABLE products ADD COLUMN image_urls text[] NOT NULL DEFAULT '{}';
ALTER TABLE products ADD CONSTRAINT products_image_urls_count_check CHECK (cardinality(image_urls) <= 8);

UPDATE products SET image_urls = ARRAY[image_url] WHERE image_url IS NOT NULL;

-- Down Migration
ALTER TABLE products DROP COLUMN image_urls;
