CREATE TABLE auth_attempts (
  peer TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX auth_attempts_by_expiry ON auth_attempts(expires);
CREATE TABLE cloud_media (
  slot INTEGER PRIMARY KEY CHECK (slot=1),
  prefix TEXT NOT NULL
);
