-- A phone receives additional Intelligence rights only from its signed-in sponsor.
ALTER TABLE connect_invites ADD COLUMN full_intelligence boolean NOT NULL DEFAULT false;
ALTER TABLE connect_devices ADD COLUMN full_intelligence boolean NOT NULL DEFAULT false;
