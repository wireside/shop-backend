-- Up Migration
CREATE TABLE employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE admin_sessions (
  sid varchar PRIMARY KEY,
  sess json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX admin_sessions_expire_idx ON admin_sessions (expire);

CREATE TABLE admin_login_limits (
  address inet PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL
);
CREATE INDEX admin_login_limits_expiry_idx ON admin_login_limits (expires_at);

CREATE TABLE admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id uuid REFERENCES employees(id),
  event text NOT NULL,
  entity_id uuid NOT NULL,
  request_id uuid NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Down Migration
DROP TABLE admin_audit, admin_login_limits, admin_sessions, employees;
