-- Allow applicant profile photos to store binary image payloads in shared
-- object storage (Railway Bucket / S3) while keeping metadata and checksums in
-- PostgreSQL and retaining legacy bytea fallback for local/unmigrated rows.

ALTER TABLE jobs.jobtrace_applicant_photos
    ADD COLUMN IF NOT EXISTS storage_key text;

ALTER TABLE jobs.jobtrace_applicant_photos
    ADD COLUMN IF NOT EXISTS byte_size integer;

ALTER TABLE jobs.jobtrace_applicant_photos
    ADD COLUMN IF NOT EXISTS sha256 text;

ALTER TABLE jobs.jobtrace_applicant_photos
    ALTER COLUMN bytes DROP NOT NULL;

ALTER TABLE jobs.jobtrace_applicant_photos
    DROP CONSTRAINT IF EXISTS jobtrace_applicant_photos_bytes_check;

ALTER TABLE jobs.jobtrace_applicant_photos
    ADD CONSTRAINT jobtrace_applicant_photos_bytes_check CHECK (
        (bytes IS NOT NULL AND octet_length(bytes) >= 1 AND octet_length(bytes) <= 2097152)
        OR (
            bytes IS NULL
            AND storage_key IS NOT NULL
            AND length(btrim(storage_key)) > 0
            AND byte_size IS NOT NULL
            AND byte_size >= 1
            AND byte_size <= 2097152
        )
    );

ALTER TABLE jobs.jobtrace_applicant_photos
    DROP CONSTRAINT IF EXISTS jobtrace_applicant_photos_storage_key_check;

ALTER TABLE jobs.jobtrace_applicant_photos
    ADD CONSTRAINT jobtrace_applicant_photos_storage_key_check CHECK (
        (storage_key IS NULL)
        OR ((length(storage_key) >= 1) AND (length(storage_key) <= 512))
    );

ALTER TABLE jobs.jobtrace_applicant_photos
    DROP CONSTRAINT IF EXISTS jobtrace_applicant_photos_sha256_check;

ALTER TABLE jobs.jobtrace_applicant_photos
    ADD CONSTRAINT jobtrace_applicant_photos_sha256_check CHECK (
        (sha256 IS NULL)
        OR (sha256 ~ '^[0-9a-f]{64}$'::text)
    );
