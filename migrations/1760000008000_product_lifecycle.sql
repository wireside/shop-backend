-- Up Migration
ALTER TABLE products
  ADD COLUMN archived boolean NOT NULL DEFAULT false,
  ADD COLUMN version integer NOT NULL DEFAULT 1;

ALTER TABLE admin_audit DROP CONSTRAINT admin_audit_employee_id_fkey,
  ADD FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE employee_invitations ALTER COLUMN created_by DROP NOT NULL,
  DROP CONSTRAINT employee_invitations_created_by_fkey,
  ADD FOREIGN KEY (created_by) REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE release_publication_outbox ALTER COLUMN employee_id DROP NOT NULL,
  DROP CONSTRAINT release_publication_outbox_employee_id_fkey,
  ADD FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL;

-- Down Migration
ALTER TABLE release_publication_outbox DROP CONSTRAINT release_publication_outbox_employee_id_fkey,
  ALTER COLUMN employee_id SET NOT NULL,
  ADD FOREIGN KEY (employee_id) REFERENCES employees(id);
ALTER TABLE employee_invitations DROP CONSTRAINT employee_invitations_created_by_fkey,
  ALTER COLUMN created_by SET NOT NULL,
  ADD FOREIGN KEY (created_by) REFERENCES employees(id);
ALTER TABLE admin_audit DROP CONSTRAINT admin_audit_employee_id_fkey,
  ADD FOREIGN KEY (employee_id) REFERENCES employees(id);
ALTER TABLE products DROP COLUMN archived, DROP COLUMN version;
