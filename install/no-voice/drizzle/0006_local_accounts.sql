CREATE TABLE local_users (
  actor TEXT PRIMARY KEY NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE local_sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  actor TEXT NOT NULL REFERENCES local_users(actor) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_by_expiry ON local_sessions(expires);
CREATE TABLE owner_setup (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  digest TEXT NOT NULL,
  expires INTEGER NOT NULL
);
