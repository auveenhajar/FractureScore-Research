SET search_path TO fracturescore_v3, pg_catalog;
-- New studies use ten anticipated surgeons and seed-first scheduling.
-- Preserve protocol and historical scheduling for already-started studies.
ALTER TABLE settings ALTER COLUMN anticipated SET DEFAULT 10;
ALTER TABLE settings ADD COLUMN scheduler_policy TEXT NOT NULL DEFAULT 'weighted'
  CHECK(scheduler_policy IN ('weighted','primary_first','seed_first','balanced_primary'));
UPDATE settings SET anticipated=CASE WHEN anticipated=6 THEN 10 ELSE anticipated END,
                    scheduler_policy='seed_first'
WHERE started=0;
ALTER TABLE settings ALTER COLUMN scheduler_policy SET DEFAULT 'seed_first';
RESET search_path;
