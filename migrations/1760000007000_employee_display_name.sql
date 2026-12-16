-- Up Migration
ALTER TABLE employees ADD COLUMN display_name text;
ALTER TABLE employees ADD CONSTRAINT employees_display_name_check
  CHECK (display_name IS NULL OR (display_name = btrim(display_name) AND length(display_name) BETWEEN 1 AND 100));

-- Down Migration
ALTER TABLE employees DROP COLUMN display_name;
