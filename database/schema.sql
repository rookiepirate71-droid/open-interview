BEGIN;

CREATE SCHEMA IF NOT EXISTS open_interview;
REVOKE ALL ON SCHEMA open_interview FROM PUBLIC;
CREATE TABLE IF NOT EXISTS open_interview.practice (
    owner_id uuid NOT NULL, -- Verified Neon Auth subject. Managed auth tables stay independent.
    ended bigint NOT NULL CHECK (ended > 0),
    mode text NOT NULL CHECK (mode IN (
        'interview', 'language', 'social_skills', 'study', 'speech_practice', 'free_conversation'
    )),
    seconds integer NOT NULL CHECK (seconds BETWEEN 1 AND 86400),
    answers integer NOT NULL CHECK (answers BETWEEN 1 AND 1000),
    words integer NOT NULL CHECK (words BETWEEN answers AND 100000),
    PRIMARY KEY (owner_id, ended)
);

-- A conflicting pre-existing table should roll back the migration.
SELECT owner_id, ended, mode, seconds, answers, words FROM open_interview.practice LIMIT 0;

-- A pre-existing table must support the API's ON CONFLICT (owner_id, ended).
DO $$
BEGIN
    IF (
        SELECT bool_and(indimmediate)
        FROM pg_index
        WHERE indrelid = 'open_interview.practice'::regclass
          AND indisunique AND indisvalid AND indpred IS NULL AND indnkeyatts = 2
          AND ARRAY(
              SELECT attname FROM pg_attribute
              WHERE attrelid = indrelid AND attnum IN (indkey[0], indkey[1])
              ORDER BY attname
          ) = ARRAY['ended', 'owner_id']::name[]
    ) IS NOT TRUE THEN
        RAISE EXCEPTION 'Expected a non-deferrable unique key on practice (owner_id, ended)';
    END IF;
END
$$;

-- Only the server-side table owner accesses this schema. Other roles get no policies.
ALTER TABLE open_interview.practice ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON open_interview.practice FROM PUBLIC;

COMMIT;
