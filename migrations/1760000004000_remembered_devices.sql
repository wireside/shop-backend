-- Up Migration
CREATE TABLE admin_remembered_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  employee_version integer NOT NULL,
  token_hash text NOT NULL UNIQUE,
  previous_token_hash text,
  expires_at timestamptz NOT NULL
);
CREATE INDEX admin_remembered_devices_previous_token_idx ON admin_remembered_devices (previous_token_hash);
CREATE INDEX admin_remembered_devices_employee_idx ON admin_remembered_devices (employee_id);

-- Down Migration
DROP TABLE admin_remembered_devices;
