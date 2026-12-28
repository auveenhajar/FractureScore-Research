SET search_path TO fracturescore_v3, pg_catalog;
-- One frozen calibration edition per study. No changes after publication.
CREATE TABLE calibration_versions (
 version INTEGER PRIMARY KEY CHECK(version>0),
 target INTEGER NOT NULL DEFAULT 10 CHECK(target BETWEEN 1 AND 50),
 published BIGINT,
 published_by TEXT
);
INSERT INTO calibration_versions(version) VALUES(1);
CREATE TABLE calibration_cases (
 id TEXT PRIMARY KEY,
 version INTEGER NOT NULL REFERENCES calibration_versions(version),
 position INTEGER NOT NULL CHECK(position>0),
 patient TEXT NOT NULL,
 ap_key TEXT NOT NULL, lat_key TEXT NOT NULL,
 annotated_ap_key TEXT, annotated_lat_key TEXT,
 reference_scores TEXT NOT NULL, explanations TEXT NOT NULL,
 teaching_notes TEXT NOT NULL DEFAULT '',
 UNIQUE(version,position), UNIQUE(version,patient)
);
CREATE TABLE calibration_responses (
 reviewer TEXT NOT NULL REFERENCES reviewers(id),
 case_id TEXT NOT NULL REFERENCES calibration_cases(id),
 scores TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
 submitted BIGINT NOT NULL, reviewed BIGINT,
 PRIMARY KEY(reviewer,case_id)
);
CREATE TABLE calibration_completion (
 reviewer TEXT NOT NULL REFERENCES reviewers(id),
 version INTEGER NOT NULL REFERENCES calibration_versions(version),
 completed BIGINT NOT NULL,
 PRIMARY KEY(reviewer,version)
);
ALTER TABLE calibration_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibration_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibration_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE calibration_completion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON calibration_versions, calibration_cases, calibration_responses, calibration_completion FROM PUBLIC, anon, authenticated, service_role;
RESET search_path;
