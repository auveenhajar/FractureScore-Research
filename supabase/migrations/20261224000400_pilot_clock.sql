SET search_path TO fracturescore_v3, pg_catalog;
-- Only new projects may be initialized as disposable pilots. Existing studies remain formal.
ALTER TABLE settings ADD COLUMN pilot_mode INTEGER NOT NULL DEFAULT 0 CHECK(pilot_mode IN (0,1));
ALTER TABLE reviewers ADD COLUMN pilot_offset_days INTEGER NOT NULL DEFAULT 0 CHECK(pilot_offset_days BETWEEN 0 AND 3650);
ALTER TABLE tasks ADD COLUMN pilot_offset_days INTEGER NOT NULL DEFAULT 0 CHECK(pilot_offset_days BETWEEN 0 AND 3650);
RESET search_path;
