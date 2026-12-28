-- Retire the abandoned calibration exercise. Never silently discard actual calibration research.
SET search_path TO fracturescore_v3, pg_catalog;
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM calibration_versions WHERE published IS NOT NULL)
    OR EXISTS (SELECT 1 FROM calibration_responses)
    OR EXISTS (SELECT 1 FROM calibration_completion) THEN
  RAISE EXCEPTION 'Published calibration or reviewer data exists; explicit study-team review required';
 END IF;
END $$;
DROP TABLE calibration_completion;
DROP TABLE calibration_responses;
DROP TABLE calibration_cases;
DROP TABLE calibration_versions;
RESET search_path;
