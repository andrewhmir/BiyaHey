-- BiyaHey! platform state (D1, database `biyahey`).
--
-- One migration file per schema change, applied with:
--   wrangler d1 migrations apply biyahey --remote
-- The local Miniflare tests apply this file verbatim through
-- `createTestWorker({ migrations: [...] })`, so the DDL is the single source of
-- truth for both environments.
--
-- Notes on the shape:
--   * `submissions` is anonymous: there is no account row. The rider keeps a
--     manage token; only `sha256(manageToken)` is stored in `token_hash`.
--   * `ip_hash` is `sha256(ip + IP_HASH_PEPPER)`; a raw IP never reaches D1.
--   * `payload` is JSON for the kind-specific part of the row (route or patch);
--     the columns beside it hold the fields moderators filter on.
--   * `moderation_events` is an append-only audit trail; decisions never
--     overwrite it.
--   * `rate_counters` is a fixed-window counter keyed by UTC window, used as the
--     hard backstop under Cloudflare WAF rate rules.

CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('route-add','route-correction')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','changes_requested','withdrawn')),
  payload TEXT NOT NULL,
  evidence_url TEXT,
  notes TEXT,
  contact_email TEXT,
  contributor_handle TEXT,
  ip_hash TEXT NOT NULL,
  dup_key TEXT,
  schema_version INTEGER NOT NULL DEFAULT 1,
  submitted_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by TEXT,
  decision_note TEXT,
  verification_method TEXT
);
CREATE INDEX submissions_status_idx ON submissions (status, submitted_at);
CREATE INDEX submissions_dup_idx ON submissions (dup_key, submitted_at);
CREATE INDEX submissions_ip_idx ON submissions (ip_hash, submitted_at);

CREATE TABLE submission_photos (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX photos_submission_idx ON submission_photos (submission_id, position);
CREATE INDEX photos_sha_idx ON submission_photos (sha256);

CREATE TABLE moderation_events (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX events_submission_idx ON moderation_events (submission_id, created_at);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'developer' CHECK (tier IN ('developer','partner')),
  scopes TEXT NOT NULL DEFAULT 'read',
  owner_email TEXT,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);

CREATE TABLE rate_counters (
  bucket TEXT NOT NULL,
  subject TEXT NOT NULL,
  window_key TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (bucket, subject, window_key)
);

CREATE TABLE blocklist (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('ip','email','device')),
  value_hash TEXT NOT NULL,
  reason TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT
);
