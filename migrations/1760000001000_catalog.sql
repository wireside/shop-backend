-- Up Migration
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (btrim(name) <> ''),
  description text NOT NULL,
  image_url text,
  price_kopecks integer NOT NULL CHECK (price_kopecks > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE product_variants (
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku text NOT NULL UNIQUE CHECK (btrim(sku) <> ''),
  size text NOT NULL CHECK (btrim(size) <> ''),
  stock integer NOT NULL CHECK (stock >= 0),
  position integer NOT NULL CHECK (position >= 0),
  PRIMARY KEY (product_id, position),
  UNIQUE (product_id, size)
);

CREATE TABLE releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (btrim(title) <> ''),
  status text NOT NULL DEFAULT 'draft',
  scheduled_at timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (status = 'draft' AND scheduled_at IS NULL AND published_at IS NULL)
    OR (status = 'scheduled' AND scheduled_at IS NOT NULL AND published_at IS NULL)
    OR (status = 'published' AND published_at IS NOT NULL)
  )
);
CREATE INDEX releases_public_idx ON releases (published_at DESC, id) WHERE status = 'published';

CREATE TABLE release_products (
  release_id uuid NOT NULL REFERENCES releases(id),
  product_id uuid NOT NULL UNIQUE REFERENCES products(id),
  position integer NOT NULL CHECK (position >= 0),
  PRIMARY KEY (release_id, position)
);

CREATE TABLE release_publication_outbox (
  release_id uuid PRIMARY KEY REFERENCES releases(id),
  employee_id uuid NOT NULL REFERENCES employees(id),
  run_at timestamptz NOT NULL,
  processed_at timestamptz
);
CREATE INDEX release_publication_due_idx ON release_publication_outbox (run_at, release_id)
  WHERE processed_at IS NULL;

CREATE TABLE catalog_revision (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 0
);
INSERT INTO catalog_revision DEFAULT VALUES;

-- Down Migration
DROP TABLE catalog_revision, release_publication_outbox, release_products, releases, product_variants, products;
