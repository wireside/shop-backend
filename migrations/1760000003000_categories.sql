-- Up Migration
CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (length(slug) <= 100 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 80)
);

CREATE UNIQUE INDEX categories_name_lower_idx ON categories (lower(name));

ALTER TABLE products ADD COLUMN category_id uuid REFERENCES categories(id);
CREATE INDEX products_category_idx ON products (category_id) WHERE category_id IS NOT NULL;

-- Down Migration
ALTER TABLE products DROP COLUMN category_id;
DROP TABLE categories;
