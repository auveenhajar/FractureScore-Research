SET search_path TO fracturescore_v3, pg_catalog;
-- Historical versions are retained, but only one active pair per coded visit.
ALTER TABLE pairs DROP CONSTRAINT pairs_patient_timepoint_key;
CREATE UNIQUE INDEX one_active_visit ON pairs(patient,timepoint) WHERE retired=0;
ALTER TABLE pairs ADD COLUMN replaces TEXT UNIQUE REFERENCES pairs(id);
ALTER TABLE pairs ADD COLUMN quarantine_reason TEXT;
ALTER TABLE pairs ADD COLUMN quarantined_at BIGINT;
-- Rescue is a distinct, separately exported assignment; it may replace an unfinished
-- experimental pathway for the selected reviewer only after explicit approval.
ALTER TABLE assignments ADD COLUMN rescue INTEGER NOT NULL DEFAULT 0 CHECK(rescue IN (0,1));
ALTER TABLE assignments DROP CONSTRAINT assignments_reviewer_pair_key;
CREATE UNIQUE INDEX one_regular_assignment ON assignments(reviewer,pair) WHERE rescue=0;
CREATE UNIQUE INDEX one_rescue_assignment ON assignments(reviewer,pair) WHERE rescue=1;
ALTER TABLE tasks DROP CONSTRAINT tasks_phase_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_phase_check CHECK(phase IN ('primary','repeat','reserve','rescue'));
ALTER TABLE tasks DROP CONSTRAINT tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK(status IN ('pending','open','done','cancelled'));
ALTER TABLE tasks ADD COLUMN cancelled_reason TEXT;
ALTER TABLE tasks ADD COLUMN washout_waived INTEGER NOT NULL DEFAULT 0 CHECK(washout_waived IN (0,1));
ALTER TABLE tasks ADD COLUMN washout_anchor BIGINT;
ALTER TABLE tasks ADD COLUMN washout_count INTEGER;
ALTER TABLE tasks ADD COLUMN corrected_at BIGINT;
RESET search_path;
