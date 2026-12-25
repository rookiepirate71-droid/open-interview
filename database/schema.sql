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

-- Only the server-side table owner accesses this schema. Other roles get no policies.
ALTER TABLE open_interview.practice ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON open_interview.practice FROM PUBLIC;

COMMIT;
