CREATE SCHEMA IF NOT EXISTS fracturescore_adaptive;
REVOKE ALL ON SCHEMA fracturescore_adaptive FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE fracturescore_adaptive.projects (
 id uuid PRIMARY KEY, owner text NOT NULL, state jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE fracturescore_adaptive.credentials (
 reviewer uuid PRIMARY KEY, project uuid NOT NULL REFERENCES fracturescore_adaptive.projects(id),
 code_hash text UNIQUE NOT NULL, session_hash text UNIQUE, session_expires timestamptz
);
CREATE INDEX adaptive_credentials_project ON fracturescore_adaptive.credentials(project);
ALTER TABLE fracturescore_adaptive.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE fracturescore_adaptive.credentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fracturescore_adaptive FROM PUBLIC, anon, authenticated, service_role;
