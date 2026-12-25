-- Additive: preserves all existing settings, scores, and assignments.
SET search_path TO fracturescore_v3, pg_catalog;
ALTER TABLE settings ALTER COLUMN anticipated SET DEFAULT 6;
CREATE TABLE recovery_proposals (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  created BIGINT NOT NULL,
  plan TEXT NOT NULL,
  approved BIGINT
);
ALTER TABLE recovery_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON recovery_proposals FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE assignments ADD COLUMN recovery_proposal_id TEXT REFERENCES recovery_proposals(id);
RESET search_path;
