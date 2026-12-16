-- Up Migration
ALTER TABLE admin_remembered_devices RENAME TO admin_devices;
ALTER TABLE admin_devices RENAME CONSTRAINT admin_remembered_devices_token_hash_key TO admin_devices_token_hash_key;
ALTER INDEX admin_remembered_devices_employee_idx RENAME TO admin_devices_employee_idx;
ALTER INDEX admin_remembered_devices_previous_token_idx RENAME TO admin_devices_previous_token_idx;
ALTER TABLE admin_devices
  ALTER COLUMN token_hash DROP NOT NULL,
  ADD COLUMN label text,
  ADD COLUMN last_seen_at timestamptz;

UPDATE admin_sessions AS sessions
SET sess = jsonb_set(sessions.sess::jsonb - 'rememberedDeviceId', '{deviceId}', to_jsonb(devices.id))::json
FROM admin_devices AS devices
WHERE sessions.sess->>'rememberedDeviceId' = devices.id::text
  AND sessions.sess->>'employeeId' = devices.employee_id::text;

WITH ordinary AS MATERIALIZED (
  SELECT sessions.sid, gen_random_uuid() AS id, employees.id AS employee_id,
         employees.session_version AS employee_version, sessions.expire AT TIME ZONE 'UTC' AS expires_at
  FROM admin_sessions AS sessions
  JOIN employees ON employees.id::text = sessions.sess->>'employeeId'
  WHERE sessions.expire > now() AT TIME ZONE 'UTC'
    AND employees.active
    AND employees.session_version::text = coalesce(sessions.sess->>'employeeVersion', '0')
    AND sessions.sess->>'rememberedDeviceId' IS NULL
    AND sessions.sess->>'deviceId' IS NULL
), registered AS (
  INSERT INTO admin_devices (id, employee_id, employee_version, expires_at)
  SELECT id, employee_id, employee_version, expires_at FROM ordinary
  RETURNING id
)
UPDATE admin_sessions AS sessions
SET sess = jsonb_set(sessions.sess::jsonb, '{deviceId}', to_jsonb(registered.id))::json
FROM ordinary JOIN registered USING (id)
WHERE sessions.sid = ordinary.sid;

CREATE INDEX admin_sessions_device_idx ON admin_sessions ((sess->>'deviceId'));

-- Down Migration
DROP INDEX admin_sessions_device_idx;

UPDATE admin_sessions AS sessions
SET sess = jsonb_set(sessions.sess::jsonb - 'deviceId', '{rememberedDeviceId}', to_jsonb(devices.id))::json
FROM admin_devices AS devices
WHERE sessions.sess->>'deviceId' = devices.id::text AND devices.token_hash IS NOT NULL;

UPDATE admin_sessions SET sess = (sess::jsonb - 'deviceId')::json
WHERE sess->>'deviceId' IS NOT NULL;
DELETE FROM admin_devices WHERE token_hash IS NULL;

ALTER TABLE admin_devices
  ALTER COLUMN token_hash SET NOT NULL,
  DROP COLUMN label,
  DROP COLUMN last_seen_at;
ALTER INDEX admin_devices_employee_idx RENAME TO admin_remembered_devices_employee_idx;
ALTER INDEX admin_devices_previous_token_idx RENAME TO admin_remembered_devices_previous_token_idx;
ALTER TABLE admin_devices RENAME CONSTRAINT admin_devices_token_hash_key TO admin_remembered_devices_token_hash_key;
ALTER TABLE admin_devices RENAME TO admin_remembered_devices;
