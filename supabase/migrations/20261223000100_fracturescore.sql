-- New dedicated schema: never run this over the original FractureScore tables.
CREATE SCHEMA fracturescore_v3;
REVOKE ALL ON SCHEMA fracturescore_v3 FROM PUBLIC, anon, authenticated, service_role;
SET search_path TO fracturescore_v3, pg_catalog;

CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK(id=1), owner TEXT NOT NULL, started INTEGER NOT NULL DEFAULT 0, core_target INTEGER NOT NULL DEFAULT 15, anticipated INTEGER NOT NULL DEFAULT 6, coverage INTEGER NOT NULL DEFAULT 3, repeat_target INTEGER NOT NULL DEFAULT 200, repeat_max INTEGER NOT NULL DEFAULT 300, repeat_floor INTEGER NOT NULL DEFAULT 150, wash_hours INTEGER NOT NULL DEFAULT 168, unrelated INTEGER NOT NULL DEFAULT 20, daily INTEGER NOT NULL DEFAULT 15);
CREATE TABLE reviewers (id TEXT PRIMARY KEY, name TEXT NOT NULL, invite_hash TEXT UNIQUE, identity TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused','withdrawn')), created BIGINT NOT NULL, demo INTEGER NOT NULL DEFAULT 0);
CREATE TABLE pairs (id TEXT PRIMARY KEY, patient TEXT NOT NULL, timepoint TEXT NOT NULL, cohort TEXT NOT NULL CHECK(cohort IN ('core','general')), ap_key TEXT NOT NULL, lat_key TEXT NOT NULL, created BIGINT NOT NULL, retired INTEGER NOT NULL DEFAULT 0, UNIQUE(patient,timepoint));
CREATE TABLE assignments (id TEXT PRIMARY KEY, reviewer TEXT NOT NULL REFERENCES reviewers(id), pair TEXT NOT NULL REFERENCES pairs(id), sequence INTEGER NOT NULL CHECK(sequence BETWEEN 0 AND 3), repeats INTEGER NOT NULL CHECK(repeats IN (0,1)), reserve INTEGER NOT NULL DEFAULT 0, created BIGINT NOT NULL, UNIQUE(reviewer,pair));
CREATE TABLE tasks (id TEXT PRIMARY KEY, assignment TEXT NOT NULL REFERENCES assignments(id), reviewer TEXT NOT NULL REFERENCES reviewers(id), pair TEXT NOT NULL REFERENCES pairs(id), position INTEGER NOT NULL, kind TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('primary','repeat','reserve')), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','open','done')), opened BIGINT, completed BIGINT, scores TEXT, note TEXT, recognition TEXT, UNIQUE(assignment,position));
CREATE UNIQUE INDEX one_open ON tasks(reviewer) WHERE status='open';
CREATE INDEX tasks_reviewer ON tasks(reviewer,status);
CREATE INDEX tasks_pair ON tasks(reviewer,pair,completed);
CREATE TABLE audit (id TEXT PRIMARY KEY, at BIGINT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL);

ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE reviewers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pairs ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA fracturescore_v3 FROM PUBLIC, anon, authenticated, service_role;
RESET search_path;

-- Private storage; the Edge Function uses server-side credentials after authorization.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('fracturescore-radiographs-v3', 'fracturescore-radiographs-v3', false, 12000000,
        ARRAY['image/jpeg','image/png','image/webp'])
; -- Fail safely if this bucket already exists.

-- Restrict direct browser access even if this project already has broad permissive policies.
-- Service-role Storage calls bypass RLS and are authorized in the Edge Function.
CREATE POLICY fracturescore_v3_no_direct_access ON storage.objects
AS RESTRICTIVE FOR ALL TO anon, authenticated
USING (bucket_id <> 'fracturescore-radiographs-v3')
WITH CHECK (bucket_id <> 'fracturescore-radiographs-v3');
