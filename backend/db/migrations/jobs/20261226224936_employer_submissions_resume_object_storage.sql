-- Allow internal employer application submissions to store immutable submitted
-- resume PDF/DOCX payloads in shared object storage (Railway Bucket / S3)
-- instead of copying binary resume_file blobs into PostgreSQL.

ALTER TABLE jobs.employer_application_submissions
    ADD COLUMN IF NOT EXISTS resume_storage_key text;

ALTER TABLE jobs.employer_application_submissions
    ADD COLUMN IF NOT EXISTS resume_file_sha256 text DEFAULT ''::text NOT NULL;

ALTER TABLE jobs.employer_application_submissions
    ADD COLUMN IF NOT EXISTS resume_file_size_bytes integer;

ALTER TABLE jobs.employer_application_submissions
    DROP CONSTRAINT IF EXISTS employer_application_submissions_resume_storage_key_check;

ALTER TABLE jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_resume_storage_key_check CHECK (
        (resume_storage_key IS NULL)
        OR ((length(resume_storage_key) >= 1) AND (length(resume_storage_key) <= 512))
    );

ALTER TABLE jobs.employer_application_submissions
    DROP CONSTRAINT IF EXISTS employer_application_submissions_resume_file_sha256_check;

ALTER TABLE jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_resume_file_sha256_check CHECK (
        (resume_file_sha256 = ''::text)
        OR (resume_file_sha256 ~ '^[0-9a-f]{64}$'::text)
    );

ALTER TABLE jobs.employer_application_submissions
    DROP CONSTRAINT IF EXISTS employer_application_submissions_resume_file_size_check;

ALTER TABLE jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_resume_file_size_check CHECK (
        (resume_file_size_bytes IS NULL)
        OR (resume_file_size_bytes >= 0)
    );
