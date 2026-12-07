CREATE TABLE centres (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  centre_id uuid NOT NULL REFERENCES centres,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (centre_id, name),
  UNIQUE (id, centre_id)
);

CREATE TABLE staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  centre_id uuid NOT NULL REFERENCES centres,
  team_id uuid NOT NULL,
  full_name text NOT NULL,
  staff_code text UNIQUE,
  email text,
  designation text,
  employment_start date,
  schedule jsonb,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (team_id, centre_id) REFERENCES teams (id, centre_id)
);
CREATE INDEX staff_team ON staff (team_id);
CREATE INDEX staff_centre ON staff (centre_id);

CREATE TABLE users (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  role text NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','manager','staff','viewer')),
  active boolean NOT NULL DEFAULT true,
  staff_id uuid UNIQUE REFERENCES staff,
  last_login timestamptz
);

CREATE TABLE "session" (
  id text PRIMARY KEY,
  token text NOT NULL UNIQUE,
  "userId" text NOT NULL REFERENCES users ON DELETE CASCADE,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "ipAddress" text,
  "userAgent" text
);
CREATE INDEX sessions_by_user ON "session" ("userId");

CREATE TABLE account (
  id text PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES users ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("providerId", "accountId")
);
CREATE INDEX account_user ON account ("userId");

CREATE TABLE verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX verification_identifier ON verification (identifier);

CREATE TABLE manager_team_assignments (
  user_id text NOT NULL REFERENCES users ON DELETE CASCADE,
  team_id uuid NOT NULL REFERENCES teams,
  PRIMARY KEY (user_id, team_id)
);

CREATE TABLE leave_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  code text NOT NULL UNIQUE,
  colour text NOT NULL CHECK (colour ~ '^#[0-9a-fA-F]{6}$'),
  classification text NOT NULL CHECK (classification IN ('leave','remote','duty','onsite')),
  sensitive boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  CHECK (NOT sensitive OR classification = 'leave')
);

CREATE TABLE leave_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES staff,
  leave_type_id uuid NOT NULL REFERENCES leave_types,
  start_date date NOT NULL,
  end_date date NOT NULL,
  duration_type text NOT NULL CHECK (duration_type IN ('full','am','pm','custom')),
  start_minute smallint NOT NULL,
  end_minute smallint NOT NULL,
  private_reason text,
  public_remarks text,
  created_by text NOT NULL REFERENCES users,
  updated_by text NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  CHECK (end_date BETWEEN start_date AND start_date + 365),
  CHECK (duration_type = 'full' OR start_date = end_date),
  CHECK (start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute)
);
CREATE INDEX leave_dates ON leave_entries (start_date, end_date) WHERE deleted_at IS NULL;
CREATE INDEX leave_staff ON leave_entries (staff_id, start_date) WHERE deleted_at IS NULL;

CREATE TABLE public_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  name text NOT NULL,
  centre_id uuid REFERENCES centres,
  active boolean NOT NULL DEFAULT true,
  UNIQUE NULLS NOT DISTINCT (date, centre_id)
);

CREATE TABLE staffing_rules (
  team_id uuid PRIMARY KEY REFERENCES teams,
  minimum integer NOT NULL CHECK (minimum >= 0),
  maximum_away integer NOT NULL CHECK (maximum_away >= 0),
  percentage integer NOT NULL CHECK (percentage BETWEEN 0 AND 100),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE system_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text REFERENCES users,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_recent ON audit_logs (created_at DESC);

CREATE TABLE access_links (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL UNIQUE REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE auth_limits (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  until_at timestamptz NOT NULL
);

WITH centre AS (INSERT INTO centres (name) VALUES ('Main Centre') RETURNING id)
INSERT INTO teams (name, centre_id) SELECT 'General', id FROM centre;

INSERT INTO leave_types (name, code, colour, classification, sensitive) VALUES
  ('Annual Leave', 'AL', '#2553b8', 'leave', false),
  ('Medical Leave', 'MC', '#b42336', 'leave', true),
  ('Off-in-Lieu', 'OIL', '#a8480a', 'leave', false),
  ('Childcare Leave', 'CCL', '#08786e', 'leave', false),
  ('Compassionate Leave', 'CL', '#525d70', 'leave', true),
  ('Unpaid Leave', 'UL', '#825137', 'leave', false),
  ('Work From Home', 'WFH', '#167047', 'remote', false),
  ('Training', 'TR', '#713ca4', 'duty', false),
  ('External Meeting', 'EM', '#4338a2', 'duty', false),
  ('Other', 'OTH', '#475569', 'duty', false);
