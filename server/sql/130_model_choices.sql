ALTER TABLE intelligence_settings
 ADD COLUMN choices jsonb,
 ADD COLUMN started_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN completed_records bigint NOT NULL DEFAULT 0;
