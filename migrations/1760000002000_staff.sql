-- Up Migration
ALTER TABLE employees
  ADD COLUMN role text NOT NULL DEFAULT 'admin',
  ADD COLUMN permissions text[] NOT NULL DEFAULT '{}',
  ADD COLUMN session_version integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT employees_role_check CHECK (role IN ('super_user', 'admin', 'employee')),
  ADD CONSTRAINT employees_permissions_check CHECK (
    permissions <@ ARRAY['manage_products', 'manage_releases']::text[]
    AND (role = 'employee' OR cardinality(permissions) = 0)
  ),
  ADD CONSTRAINT employees_owner_active_check CHECK (role <> 'super_user' OR active);

ALTER TABLE employees ALTER COLUMN role SET DEFAULT 'employee';

CREATE UNIQUE INDEX employees_single_owner_idx ON employees (role) WHERE role = 'super_user';

CREATE TABLE employee_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = lower(email)),
  role text NOT NULL CHECK (role IN ('admin', 'employee')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_by uuid NOT NULL REFERENCES employees(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX employee_invitations_pending_email_idx ON employee_invitations (email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- Down Migration
DROP TABLE employee_invitations;
DROP INDEX employees_single_owner_idx;
ALTER TABLE employees DROP COLUMN session_version, DROP COLUMN permissions, DROP COLUMN role;
