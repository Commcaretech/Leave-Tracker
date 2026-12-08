CREATE TABLE password_reset_codes (
  user_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL
);
