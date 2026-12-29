-- Linear Jobs Next-Level additions:
--   1. jobs.offer_share_links           (revocable/expiring read-only offer snapshots)
--   2. jobs.employer_interview_scorecards (structured hiring interview scorecards)
--   3. jobs.employer_erp_sync_failures  (per-record retry / dead-letter state)

CREATE TABLE IF NOT EXISTS jobs.offer_share_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_profile_id uuid NOT NULL,
    slug text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    snapshot jsonb NOT NULL,
    view_count integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT offer_share_links_pkey PRIMARY KEY (id),
    CONSTRAINT offer_share_links_slug_key UNIQUE (slug),
    CONSTRAINT offer_share_links_slug_check CHECK (((char_length(slug) >= 16) AND (char_length(slug) <= 64))),
    CONSTRAINT offer_share_links_title_check CHECK ((char_length(title) <= 140)),
    CONSTRAINT offer_share_links_view_count_check CHECK ((view_count >= 0)),
    CONSTRAINT offer_share_links_snapshot_object_check CHECK ((jsonb_typeof(snapshot) = 'object'::text))
);

CREATE INDEX IF NOT EXISTS offer_share_links_owner_created_idx
    ON jobs.offer_share_links USING btree (owner_profile_id, created_at DESC);

CREATE INDEX IF NOT EXISTS offer_share_links_active_slug_idx
    ON jobs.offer_share_links USING btree (slug)
    WHERE (revoked_at IS NULL);

CREATE TABLE IF NOT EXISTS jobs.employer_interview_scorecards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    posting_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    interviewer_profile_id uuid NOT NULL,
    stage text DEFAULT 'interview'::text NOT NULL,
    overall_score smallint NOT NULL,
    recommendation text NOT NULL,
    rubric jsonb DEFAULT '[]'::jsonb NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_interview_scorecards_pkey PRIMARY KEY (id),
    CONSTRAINT employer_interview_scorecards_unique_reviewer_stage UNIQUE (submission_id, interviewer_profile_id, stage),
    CONSTRAINT employer_interview_scorecards_stage_check CHECK (((char_length(btrim(stage)) >= 1) AND (char_length(btrim(stage)) <= 64))),
    CONSTRAINT employer_interview_scorecards_overall_score_check CHECK (((overall_score >= 1) AND (overall_score <= 5))),
    CONSTRAINT employer_interview_scorecards_recommendation_check CHECK ((recommendation = ANY (ARRAY['strong_yes'::text, 'yes'::text, 'mixed'::text, 'no'::text, 'strong_no'::text]))),
    CONSTRAINT employer_interview_scorecards_rubric_array_check CHECK ((jsonb_typeof(rubric) = 'array'::text)),
    CONSTRAINT employer_interview_scorecards_summary_check CHECK ((char_length(summary) <= 4000))
);

CREATE INDEX IF NOT EXISTS employer_interview_scorecards_org_submission_idx
    ON jobs.employer_interview_scorecards USING btree (organization_id, submission_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS employer_interview_scorecards_org_posting_idx
    ON jobs.employer_interview_scorecards USING btree (organization_id, posting_id);

CREATE TABLE IF NOT EXISTS jobs.employer_erp_sync_failures (
    organization_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    first_failed_at timestamp with time zone DEFAULT now() NOT NULL,
    last_failed_at timestamp with time zone DEFAULT now() NOT NULL,
    next_retry_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT employer_erp_sync_failures_pkey PRIMARY KEY (organization_id, entity_type, entity_id),
    CONSTRAINT employer_erp_sync_failures_entity_type_check CHECK ((entity_type = ANY (ARRAY['posting'::text, 'submission'::text]))),
    CONSTRAINT employer_erp_sync_failures_attempts_check CHECK ((attempts >= 1)),
    CONSTRAINT employer_erp_sync_failures_last_error_check CHECK ((char_length(last_error) <= 320))
);

CREATE INDEX IF NOT EXISTS employer_erp_sync_failures_due_idx
    ON jobs.employer_erp_sync_failures USING btree (organization_id, next_retry_at)
    WHERE (resolved_at IS NULL);
