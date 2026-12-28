-- Modular Migration (jobs): Schema, Tables, Constraints, Indexes, Functions, Triggers, RLS.

CREATE SCHEMA IF NOT EXISTS jobs;

SET LOCAL search_path TO jobs, public;


-- === SEQS ===

CREATE SEQUENCE jobs.jobtrace_ai_apply_starts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE jobs.jobtrace_job_sources_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE jobs.jobtrace_source_health_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE jobs.jobtrace_usage_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;



-- === TABLES ===

CREATE TABLE jobs.companies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    legal_name text DEFAULT ''::text NOT NULL,
    normalized_name text DEFAULT ''::text NOT NULL,
    domain text,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    short_description text DEFAULT ''::text NOT NULL,
    industry text DEFAULT ''::text NOT NULL,
    naics_code text DEFAULT ''::text NOT NULL,
    sic_code text DEFAULT ''::text NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    logo_url text DEFAULT ''::text NOT NULL,
    logo_source text DEFAULT ''::text NOT NULL,
    logo_fetched_at timestamp with time zone,
    favicon_url text DEFAULT ''::text NOT NULL,
    brand_color text DEFAULT ''::text NOT NULL,
    hq_country text DEFAULT ''::text NOT NULL,
    hq_region text DEFAULT ''::text NOT NULL,
    hq_city text DEFAULT ''::text NOT NULL,
    hq_address text DEFAULT ''::text NOT NULL,
    employee_count integer,
    employee_range text DEFAULT ''::text NOT NULL,
    revenue_usd bigint,
    founded_year integer,
    company_type text DEFAULT 'unknown'::text NOT NULL,
    lifecycle_status text DEFAULT 'active'::text NOT NULL,
    parent_company_id uuid,
    website_url text DEFAULT ''::text NOT NULL,
    careers_url text DEFAULT ''::text NOT NULL,
    linkedin_url text DEFAULT ''::text NOT NULL,
    github_org text DEFAULT ''::text NOT NULL,
    profile jsonb DEFAULT '{}'::jsonb NOT NULL,
    field_sources jsonb DEFAULT '{}'::jsonb NOT NULL,
    content_hash text DEFAULT ''::text NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    confidence smallint DEFAULT 0 NOT NULL,
    enrichment_status text DEFAULT 'pending'::text NOT NULL,
    first_enriched_at timestamp with time zone,
    last_enriched_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT companies_company_type_check CHECK ((company_type = ANY (ARRAY['unknown'::text, 'public'::text, 'private'::text, 'nonprofit'::text, 'government'::text, 'education'::text]))),
    CONSTRAINT companies_confidence_check CHECK (((confidence >= 0) AND (confidence <= 100))),
    CONSTRAINT companies_employee_count_check CHECK (((employee_count IS NULL) OR (employee_count >= 0))),
    CONSTRAINT companies_enrichment_status_check CHECK ((enrichment_status = ANY (ARRAY['pending'::text, 'enriched'::text, 'partial'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT companies_founded_year_check CHECK (((founded_year IS NULL) OR ((founded_year >= 1600) AND (founded_year <= 2100)))),
    CONSTRAINT companies_lifecycle_status_check CHECK ((lifecycle_status = ANY (ARRAY['active'::text, 'acquired'::text, 'dissolved'::text, 'renamed'::text, 'unknown'::text]))),
    CONSTRAINT companies_revenue_usd_check CHECK (((revenue_usd IS NULL) OR (revenue_usd >= 0)))
);

CREATE TABLE jobs.company_enrichment_queue (
    company_id uuid NOT NULL,
    source text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    priority smallint DEFAULT 100 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    claimed_by text DEFAULT ''::text NOT NULL,
    lease_expires_at timestamp with time zone,
    last_status text DEFAULT ''::text NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    last_success_at timestamp with time zone,
    cursor text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_enrichment_queue_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text, 'skipped'::text])))
);

CREATE TABLE jobs.company_events (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    company_id uuid NOT NULL,
    kind text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    source text DEFAULT ''::text NOT NULL,
    CONSTRAINT company_events_kind_check CHECK ((kind = ANY (ARRAY['created'::text, 'enriched'::text, 'name_changed'::text, 'domain_changed'::text, 'logo_changed'::text, 'description_changed'::text, 'hq_changed'::text, 'headcount_changed'::text, 'industry_changed'::text, 'lifecycle_changed'::text, 'identifier_added'::text, 'merged'::text, 'board_linked'::text, 'first_job_seen'::text, 'jobs_posted'::text, 'jobs_removed'::text, 'hiring_surge'::text, 'hiring_slowdown'::text])))
);

CREATE TABLE jobs.company_hiring_snapshots (
    company_id uuid NOT NULL,
    snapshot_date date NOT NULL,
    open_jobs integer DEFAULT 0 NOT NULL,
    new_jobs integer DEFAULT 0 NOT NULL,
    removed_jobs integer DEFAULT 0 NOT NULL,
    reposted_jobs integer DEFAULT 0 NOT NULL,
    remote_jobs integer DEFAULT 0 NOT NULL,
    avg_ghost_score integer DEFAULT 0 NOT NULL,
    departments jsonb DEFAULT '{}'::jsonb NOT NULL,
    locations jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_hiring_snapshots_avg_ghost_score_check CHECK (((avg_ghost_score >= 0) AND (avg_ghost_score <= 100))),
    CONSTRAINT company_hiring_snapshots_new_jobs_check CHECK ((new_jobs >= 0)),
    CONSTRAINT company_hiring_snapshots_open_jobs_check CHECK ((open_jobs >= 0)),
    CONSTRAINT company_hiring_snapshots_remote_jobs_check CHECK ((remote_jobs >= 0)),
    CONSTRAINT company_hiring_snapshots_removed_jobs_check CHECK ((removed_jobs >= 0)),
    CONSTRAINT company_hiring_snapshots_reposted_jobs_check CHECK ((reposted_jobs >= 0))
);

CREATE TABLE jobs.company_identifiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    kind text NOT NULL,
    value text NOT NULL,
    confidence smallint DEFAULT 100 NOT NULL,
    source text DEFAULT ''::text NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_identifiers_confidence_check CHECK (((confidence >= 0) AND (confidence <= 100))),
    CONSTRAINT company_identifiers_kind_check CHECK ((kind = ANY (ARRAY['domain'::text, 'lei'::text, 'cik'::text, 'ein'::text, 'uei'::text, 'cage'::text, 'duns'::text, 'ticker'::text, 'wikidata'::text, 'linkedin'::text, 'github'::text, 'crunchbase'::text, 'opencorporates'::text, 'ats_board'::text])))
);

CREATE TABLE jobs.company_opening_stats (
    company_slug text NOT NULL,
    source text DEFAULT 'board'::text NOT NULL,
    open_roles integer,
    new_roles_7d integer,
    remote_roles integer,
    role_mix jsonb DEFAULT '[]'::jsonb NOT NULL,
    checked_at timestamp with time zone,
    attempted_at timestamp with time zone,
    failures integer DEFAULT 0 NOT NULL,
    CONSTRAINT company_opening_stats_counts_check CHECK ((((open_roles IS NULL) OR (open_roles >= 0)) AND ((new_roles_7d IS NULL) OR (new_roles_7d >= 0)) AND ((remote_roles IS NULL) OR (remote_roles >= 0)) AND (failures >= 0))),
    CONSTRAINT company_opening_stats_role_mix_check CHECK (((jsonb_typeof(role_mix) = 'array'::text) AND (octet_length((role_mix)::text) <= 4096))),
    CONSTRAINT company_opening_stats_slug_check CHECK (((company_slug <> ''::text) AND (char_length(company_slug) <= 160))),
    CONSTRAINT company_opening_stats_source_check CHECK ((source = ANY (ARRAY['board'::text, 'companion'::text])))
);

CREATE TABLE jobs.company_openings (
    company_slug text NOT NULL,
    url text NOT NULL,
    title text NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    remote boolean DEFAULT false NOT NULL,
    posted_at timestamp with time zone,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_openings_text_check CHECK (((title <> ''::text) AND (char_length(title) <= 200) AND (char_length(location) <= 160) AND (url ~ '^https://'::text) AND (char_length(url) <= 1000)))
);

CREATE TABLE jobs.company_revisions (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    company_id uuid NOT NULL,
    revision integer NOT NULL,
    content_hash text NOT NULL,
    snapshot jsonb NOT NULL,
    changed_fields text[] DEFAULT '{}'::text[] NOT NULL,
    diff jsonb DEFAULT '{}'::jsonb NOT NULL,
    source text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.employer_applicant_assignments (
    submission_id uuid NOT NULL,
    organization_id uuid NOT NULL,
    assignee_profile_id uuid NOT NULL,
    assigned_by_profile_id uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.employer_applicant_events (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    organization_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    actor_profile_id uuid,
    kind text NOT NULL,
    from_stage text,
    to_stage text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.employer_applicant_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    author_profile_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_applicant_notes_body_check CHECK (((length(btrim(body)) >= 1) AND (length(btrim(body)) <= 10000)))
);

CREATE TABLE jobs.employer_application_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    posting_id uuid NOT NULL,
    catalog_job_id uuid,
    candidate_profile_id uuid NOT NULL,
    private_application_id uuid,
    resume_id uuid,
    resume_variant_id uuid,
    resume_title text DEFAULT ''::text NOT NULL,
    resume_filename text DEFAULT ''::text NOT NULL,
    resume_content_type text DEFAULT ''::text NOT NULL,
    resume_file bytea,
    resume_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    contact_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    cover_letter text DEFAULT ''::text NOT NULL,
    answers_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    consent_version text NOT NULL,
    consented_at timestamp with time zone NOT NULL,
    idempotency_key text DEFAULT ''::text NOT NULL,
    stage text DEFAULT 'new'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_application_answers_check CHECK ((jsonb_typeof(answers_snapshot) = 'object'::text)),
    CONSTRAINT employer_application_contact_check CHECK ((jsonb_typeof(contact_snapshot) = 'object'::text)),
    CONSTRAINT employer_application_resume_check CHECK ((jsonb_typeof(resume_snapshot) = 'object'::text)),
    CONSTRAINT employer_application_submissions_stage_check CHECK ((stage = ANY (ARRAY['new'::text, 'screening'::text, 'interview'::text, 'offer'::text, 'hired'::text, 'rejected'::text, 'withdrawn'::text])))
);

CREATE TABLE jobs.employer_audit_records (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    organization_id uuid NOT NULL,
    actor_profile_id uuid,
    action text NOT NULL,
    target_type text NOT NULL,
    target_id text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.employer_company_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    claimant_profile_id uuid NOT NULL,
    domain text NOT NULL,
    verification_token_hash bytea,
    status text DEFAULT 'pending'::text NOT NULL,
    expires_at timestamp with time zone,
    verified_at timestamp with time zone,
    reviewed_by_profile_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_company_claims_domain_check CHECK (((length(btrim(domain)) >= 3) AND (length(btrim(domain)) <= 253))),
    CONSTRAINT employer_company_claims_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'verified'::text, 'manual_pending'::text, 'manual_verified'::text, 'rejected'::text, 'expired'::text]))),
    CONSTRAINT employer_company_claims_token_check CHECK (((verification_token_hash IS NULL) OR (octet_length(verification_token_hash) = 32)))
);

CREATE TABLE jobs.employer_erp_links (
    employer_org_id uuid NOT NULL,
    erp_tenant_id uuid NOT NULL,
    erp_company_id text NOT NULL,
    linked_by_profile_id uuid,
    last_synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_erp_links_erp_company_id_check CHECK (((char_length(btrim(erp_company_id)) >= 1) AND (char_length(btrim(erp_company_id)) <= 128)))
);

CREATE TABLE jobs.employer_interviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    created_by_profile_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    meeting_url text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'scheduled'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_interviews_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'cancelled'::text, 'completed'::text]))),
    CONSTRAINT employer_interviews_time_check CHECK (((ends_at > starts_at) AND (ends_at <= (starts_at + '24:00:00'::interval))))
);

CREATE TABLE jobs.employer_job_posting_versions (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    posting_id uuid NOT NULL,
    version integer NOT NULL,
    changed_by_profile_id uuid,
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.employer_job_postings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    catalog_job_id uuid,
    created_by_profile_id uuid NOT NULL,
    idempotency_key text DEFAULT ''::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    department text DEFAULT ''::text NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    work_mode text DEFAULT 'on_site'::text NOT NULL,
    employment_type text DEFAULT 'full_time'::text NOT NULL,
    seniority text DEFAULT ''::text NOT NULL,
    salary_min integer,
    salary_max integer,
    salary_currency text DEFAULT 'USD'::text NOT NULL,
    sponsorship boolean DEFAULT false NOT NULL,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    benefits text[] DEFAULT '{}'::text[] NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    screening_questions jsonb DEFAULT '[]'::jsonb NOT NULL,
    application_route text DEFAULT 'internal'::text NOT NULL,
    apply_url text DEFAULT ''::text NOT NULL,
    apply_email text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    published_at timestamp with time zone,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    industry text DEFAULT ''::text NOT NULL,
    company_size text DEFAULT ''::text NOT NULL,
    CONSTRAINT employer_job_postings_application_route_check CHECK ((application_route = ANY (ARRAY['internal'::text, 'email'::text, 'external'::text]))),
    CONSTRAINT employer_job_postings_employment_type_check CHECK ((employment_type = ANY (ARRAY['full_time'::text, 'part_time'::text, 'contract'::text, 'temporary'::text, 'internship'::text]))),
    CONSTRAINT employer_job_postings_questions_check CHECK ((jsonb_typeof(screening_questions) = 'array'::text)),
    CONSTRAINT employer_job_postings_route_check CHECK (((application_route = 'internal'::text) OR ((application_route = 'email'::text) AND (NULLIF(btrim(apply_email), ''::text) IS NOT NULL)) OR ((application_route = 'external'::text) AND (NULLIF(btrim(apply_url), ''::text) IS NOT NULL)))),
    CONSTRAINT employer_job_postings_salary_check CHECK ((((salary_min IS NULL) OR (salary_min >= 0)) AND ((salary_max IS NULL) OR (salary_max >= 0)) AND ((salary_min IS NULL) OR (salary_max IS NULL) OR (salary_min <= salary_max)))),
    CONSTRAINT employer_job_postings_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'paused'::text, 'closed'::text]))),
    CONSTRAINT employer_job_postings_version_check CHECK ((version > 0)),
    CONSTRAINT employer_job_postings_work_mode_check CHECK ((work_mode = ANY (ARRAY['remote'::text, 'hybrid'::text, 'on_site'::text])))
);

CREATE TABLE jobs.employer_memberships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    profile_id uuid,
    invite_email text,
    role text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    invited_by_profile_id uuid,
    invited_at timestamp with time zone DEFAULT now() NOT NULL,
    joined_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_memberships_email_length_check CHECK (((invite_email IS NULL) OR (length(invite_email) <= 254))),
    CONSTRAINT employer_memberships_identity_check CHECK (((profile_id IS NOT NULL) OR (NULLIF(btrim(invite_email), ''::text) IS NOT NULL))),
    CONSTRAINT employer_memberships_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'recruiter'::text, 'hiring_manager'::text]))),
    CONSTRAINT employer_memberships_status_check CHECK ((status = ANY (ARRAY['invited'::text, 'active'::text, 'revoked'::text])))
);

CREATE TABLE jobs.employer_message_threads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    subject text DEFAULT ''::text NOT NULL,
    candidate_email text DEFAULT ''::text NOT NULL,
    last_message_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.employer_messages (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    organization_id uuid NOT NULL,
    thread_id uuid NOT NULL,
    sender_profile_id uuid,
    direction text NOT NULL,
    body text NOT NULL,
    delivery_status text DEFAULT 'queued'::text NOT NULL,
    provider_id text DEFAULT ''::text NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text DEFAULT ''::text NOT NULL,
    CONSTRAINT employer_messages_body_check CHECK (((length(btrim(body)) >= 1) AND (length(btrim(body)) <= 20000))),
    CONSTRAINT employer_messages_delivery_status_check CHECK ((delivery_status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text, 'received'::text]))),
    CONSTRAINT employer_messages_direction_check CHECK ((direction = ANY (ARRAY['employer'::text, 'candidate'::text]))),
    CONSTRAINT employer_messages_idempotency_key_check CHECK ((length(idempotency_key) <= 200))
);

CREATE TABLE jobs.employer_notifications (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    organization_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    submission_id uuid,
    posting_id uuid,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.employer_organizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    catalog_company_id uuid,
    name text NOT NULL,
    slug text NOT NULL,
    website_url text DEFAULT ''::text NOT NULL,
    claimed_domain text DEFAULT ''::text NOT NULL,
    verification_status text DEFAULT 'unverified'::text NOT NULL,
    verification_method text DEFAULT ''::text NOT NULL,
    created_by_profile_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employer_organizations_domain_length_check CHECK ((length(claimed_domain) <= 253)),
    CONSTRAINT employer_organizations_name_length_check CHECK (((length(btrim(name)) >= 2) AND (length(btrim(name)) <= 160))),
    CONSTRAINT employer_organizations_verification_method_check CHECK ((verification_method = ANY (ARRAY[''::text, 'dns'::text, 'manual'::text]))),
    CONSTRAINT employer_organizations_verification_status_check CHECK ((verification_status = ANY (ARRAY['unverified'::text, 'pending'::text, 'verified'::text, 'manual_pending'::text, 'manual_verified'::text, 'rejected'::text])))
);

CREATE TABLE jobs.fx_rates (
    currency text NOT NULL,
    usd_per_unit numeric(24,12) NOT NULL,
    source text DEFAULT 'seed'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fx_rates_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT fx_rates_rate_check CHECK (((usd_per_unit > (0)::numeric) AND (usd_per_unit < (1000000)::numeric))),
    CONSTRAINT fx_rates_source_check CHECK (((length(source) >= 1) AND (length(source) <= 40)))
);

CREATE TABLE jobs.interview_prep_items (
    plan_id uuid NOT NULL,
    skill_id text NOT NULL,
    lexicon_name text DEFAULT ''::text NOT NULL,
    display_name text DEFAULT ''::text NOT NULL,
    checked boolean DEFAULT false NOT NULL,
    covered boolean DEFAULT false NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);

CREATE TABLE jobs.interview_prep_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    job_id uuid,
    resume_id uuid,
    title text DEFAULT ''::text NOT NULL,
    target_skills text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_ai_apply_limits (
    mode text NOT NULL,
    daily_max integer NOT NULL,
    hourly_max integer NOT NULL,
    per_site_daily_max integer NOT NULL,
    min_gap_seconds integer NOT NULL,
    queue_max integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_ai_apply_limits_daily_max_check CHECK (((daily_max >= 0) AND (daily_max <= 500))),
    CONSTRAINT jobtrace_ai_apply_limits_hourly_max_check CHECK (((hourly_max >= 0) AND (hourly_max <= 120))),
    CONSTRAINT jobtrace_ai_apply_limits_min_gap_seconds_check CHECK (((min_gap_seconds >= 0) AND (min_gap_seconds <= 3600))),
    CONSTRAINT jobtrace_ai_apply_limits_mode_check CHECK ((mode = ANY (ARRAY['manual'::text, 'hybrid'::text, 'auto'::text]))),
    CONSTRAINT jobtrace_ai_apply_limits_per_site_daily_max_check CHECK (((per_site_daily_max >= 1) AND (per_site_daily_max <= 50))),
    CONSTRAINT jobtrace_ai_apply_limits_queue_max_check CHECK (((queue_max >= 1) AND (queue_max <= 2000)))
);

CREATE TABLE jobs.jobtrace_ai_apply_run_answers (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    run_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    question_norm text NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    field_type text DEFAULT ''::text NOT NULL,
    options text[] DEFAULT '{}'::text[] NOT NULL,
    required boolean DEFAULT false NOT NULL,
    answer text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'none'::text NOT NULL,
    review text DEFAULT ''::text NOT NULL,
    corrected_answer text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_ai_apply_run_answers_question_norm_check CHECK (((length(question_norm) >= 1) AND (length(question_norm) <= 500))),
    CONSTRAINT jobtrace_ai_apply_run_answers_review_check CHECK ((review = ANY (ARRAY[''::text, 'correct'::text, 'corrected'::text]))),
    CONSTRAINT jobtrace_ai_apply_run_answers_source_check CHECK ((source = ANY (ARRAY['library'::text, 'profile'::text, 'ai'::text, 'template'::text, 'none'::text])))
);

CREATE TABLE jobs.jobtrace_ai_apply_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    application_id uuid NOT NULL,
    job_id uuid,
    origin text DEFAULT 'manual'::text NOT NULL,
    channel text DEFAULT 'browser'::text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    apply_url text DEFAULT ''::text NOT NULL,
    ats_provider text DEFAULT ''::text NOT NULL,
    site_key text DEFAULT ''::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    runner_id text DEFAULT ''::text NOT NULL,
    lease_expires_at timestamp with time zone,
    reason text DEFAULT ''::text NOT NULL,
    confirmation text DEFAULT ''::text NOT NULL,
    steps jsonb DEFAULT '[]'::jsonb NOT NULL,
    credit_charged boolean DEFAULT false NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    total_attempts integer DEFAULT 0 NOT NULL,
    ai_providers text[] DEFAULT '{}'::text[] NOT NULL,
    confirmation_url text DEFAULT ''::text NOT NULL,
    confirmation_snippet text DEFAULT ''::text NOT NULL,
    proof_hash text DEFAULT ''::text NOT NULL,
    proof_signature text DEFAULT ''::text NOT NULL,
    proof_captured_at timestamp with time zone,
    proof_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    hold_reason text DEFAULT ''::text NOT NULL,
    hold_until timestamp with time zone,
    approved boolean DEFAULT false NOT NULL,
    approved_answers jsonb DEFAULT '[]'::jsonb NOT NULL,
    review_answers jsonb DEFAULT '[]'::jsonb NOT NULL,
    proof_screenshots jsonb DEFAULT '[]'::jsonb NOT NULL,
    needs_you_alerted_at timestamp with time zone,
    CONSTRAINT jobtrace_ai_apply_runs_channel_check CHECK ((channel = ANY (ARRAY['browser'::text, 'email'::text]))),
    CONSTRAINT jobtrace_ai_apply_runs_origin_check CHECK ((origin = ANY (ARRAY['manual'::text, 'auto'::text, 'hybrid'::text]))),
    CONSTRAINT jobtrace_ai_apply_runs_review_arrays_check CHECK (((jsonb_typeof(approved_answers) = 'array'::text) AND (jsonb_typeof(review_answers) = 'array'::text) AND (jsonb_typeof(proof_screenshots) = 'array'::text))),
    CONSTRAINT jobtrace_ai_apply_runs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'needs_user'::text, 'submitted'::text, 'failed'::text, 'canceled'::text])))
);

CREATE TABLE jobs.jobtrace_ai_apply_screenshot_objects (
    object_key text NOT NULL,
    profile_id uuid NOT NULL,
    run_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_ai_apply_screenshot_objects_key_check CHECK (((object_key ~~ 'private/ai-apply/%'::text) AND (length(object_key) <= 200)))
);

CREATE TABLE jobs.jobtrace_ai_apply_settings (
    profile_id uuid NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    mode text DEFAULT 'manual'::text NOT NULL,
    accept_required_consents boolean DEFAULT false NOT NULL,
    site_password_enc bytea,
    site_password_set_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    site_username text,
    auto_threshold integer DEFAULT 75 NOT NULL,
    review_queue_cap integer DEFAULT 15 NOT NULL,
    auto_tailor boolean DEFAULT false NOT NULL,
    daily_limit integer,
    reapply_cooldown_days integer DEFAULT 90 NOT NULL,
    review_before_submit boolean DEFAULT true NOT NULL,
    consent_at timestamp with time zone,
    consent_version text DEFAULT ''::text NOT NULL,
    consent_actor text DEFAULT ''::text NOT NULL,
    needs_you_digest_at timestamp with time zone,
    CONSTRAINT jobtrace_ai_apply_settings_auto_threshold_check CHECK (((auto_threshold >= 45) AND (auto_threshold <= 95))),
    CONSTRAINT jobtrace_ai_apply_settings_consent_check CHECK (((consent_actor = ANY (ARRAY[''::text, 'self'::text, 'admin'::text])) AND (length(consent_version) <= 80) AND ((consent_at IS NULL) = (consent_version = ''::text)))),
    CONSTRAINT jobtrace_ai_apply_settings_daily_limit_check CHECK (((daily_limit IS NULL) OR ((daily_limit >= 1) AND (daily_limit <= 500)))),
    CONSTRAINT jobtrace_ai_apply_settings_mode_check CHECK ((mode = ANY (ARRAY['manual'::text, 'auto'::text, 'hybrid'::text]))),
    CONSTRAINT jobtrace_ai_apply_settings_reapply_cooldown_check CHECK (((reapply_cooldown_days >= 0) AND (reapply_cooldown_days <= 365))),
    CONSTRAINT jobtrace_ai_apply_settings_review_queue_cap_check CHECK (((review_queue_cap >= 5) AND (review_queue_cap <= 100))),
    CONSTRAINT jobtrace_ai_apply_settings_site_username_check CHECK (((site_username IS NULL) OR ((length(TRIM(BOTH FROM site_username)) >= 3) AND (length(TRIM(BOTH FROM site_username)) <= 80) AND (site_username !~ '[[:space:]]'::text))))
);

CREATE TABLE jobs.jobtrace_ai_apply_site_pacing (
    site_key text NOT NULL,
    next_start_at timestamp with time zone DEFAULT now() NOT NULL,
    cooldown_until timestamp with time zone,
    cooldown_reason text DEFAULT ''::text NOT NULL,
    strikes integer DEFAULT 0 NOT NULL,
    last_strike_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_ai_apply_site_policy (
    id boolean DEFAULT true NOT NULL,
    site_min_gap_seconds integer DEFAULT 20 NOT NULL,
    site_max_running integer DEFAULT 4 NOT NULL,
    provider_max_running integer DEFAULT 60 NOT NULL,
    captcha_cooldown_mins integer DEFAULT 60 NOT NULL,
    max_cooldown_mins integer DEFAULT 1440 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_ai_apply_site_policy_captcha_cooldown_mins_check CHECK (((captcha_cooldown_mins >= 1) AND (captcha_cooldown_mins <= 1440))),
    CONSTRAINT jobtrace_ai_apply_site_policy_id_check CHECK (id),
    CONSTRAINT jobtrace_ai_apply_site_policy_max_cooldown_mins_check CHECK (((max_cooldown_mins >= 1) AND (max_cooldown_mins <= 10080))),
    CONSTRAINT jobtrace_ai_apply_site_policy_provider_max_running_check CHECK (((provider_max_running >= 1) AND (provider_max_running <= 5000))),
    CONSTRAINT jobtrace_ai_apply_site_policy_site_max_running_check CHECK (((site_max_running >= 1) AND (site_max_running <= 500))),
    CONSTRAINT jobtrace_ai_apply_site_policy_site_min_gap_seconds_check CHECK (((site_min_gap_seconds >= 0) AND (site_min_gap_seconds <= 3600)))
);

CREATE TABLE jobs.jobtrace_ai_apply_starts (
    id bigint NOT NULL,
    profile_id uuid NOT NULL,
    origin text DEFAULT 'manual'::text NOT NULL,
    site_key text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_answer_requests (
    profile_id uuid NOT NULL,
    question_norm text NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    field_type text DEFAULT ''::text NOT NULL,
    options text[] DEFAULT '{}'::text[] NOT NULL,
    seen_count integer DEFAULT 1 NOT NULL,
    last_run_id uuid,
    last_job_title text DEFAULT ''::text NOT NULL,
    last_company text DEFAULT ''::text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    dismissed_at timestamp with time zone,
    CONSTRAINT jobtrace_answer_requests_question_norm_check CHECK (((length(question_norm) >= 1) AND (length(question_norm) <= 500)))
);

CREATE TABLE jobs.jobtrace_answers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    category text DEFAULT 'general'::text NOT NULL,
    question text NOT NULL,
    answer text DEFAULT ''::text NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_applicant_photos (
    profile_id uuid NOT NULL,
    content_type text NOT NULL,
    bytes bytea NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_applicant_photos_bytes_check CHECK (((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 2097152))),
    CONSTRAINT jobtrace_applicant_photos_content_type_check CHECK ((content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text])))
);

CREATE TABLE jobs.jobtrace_applicant_profile (
    profile_id uuid NOT NULL,
    full_name text DEFAULT ''::text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    work_authorized boolean,
    needs_sponsorship boolean,
    willing_to_relocate boolean,
    salary_expectation text DEFAULT ''::text NOT NULL,
    linkedin_url text DEFAULT ''::text NOT NULL,
    github_url text DEFAULT ''::text NOT NULL,
    portfolio_url text DEFAULT ''::text NOT NULL,
    gender text DEFAULT ''::text NOT NULL,
    veteran_status text DEFAULT ''::text NOT NULL,
    disability_status text DEFAULT ''::text NOT NULL,
    extra jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    apply_inbox_local_part text,
    apply_inbox_address text,
    apply_inbox_enabled boolean DEFAULT false NOT NULL,
    employment_status text DEFAULT ''::text NOT NULL,
    start_mode text DEFAULT ''::text NOT NULL,
    start_date date,
    date_of_birth date,
    address_line2 text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    region text DEFAULT ''::text NOT NULL,
    postal_code text DEFAULT ''::text NOT NULL,
    country text DEFAULT ''::text NOT NULL,
    nationality text DEFAULT ''::text NOT NULL,
    race_ethnicity text DEFAULT ''::text NOT NULL,
    sexual_orientation text DEFAULT ''::text NOT NULL,
    transgender text DEFAULT ''::text NOT NULL,
    authorized_countries text[] DEFAULT '{}'::text[] NOT NULL,
    security_clearance text DEFAULT ''::text NOT NULL,
    drivers_license boolean,
    comp_currency text DEFAULT 'USD'::text NOT NULL,
    current_salary integer,
    expected_bonus integer,
    wants_equity boolean,
    gpa numeric(6,2),
    gpa_scale numeric(6,2),
    CONSTRAINT jobtrace_applicant_profile_gpa_check CHECK (((gpa IS NULL) OR ((gpa >= (0)::numeric) AND (gpa_scale IS NOT NULL) AND (gpa <= gpa_scale)))),
    CONSTRAINT jobtrace_applicant_profile_pay_check CHECK ((((current_salary IS NULL) OR ((current_salary >= 0) AND (current_salary <= 10000000))) AND ((expected_bonus IS NULL) OR ((expected_bonus >= 0) AND (expected_bonus <= 10000000))))),
    CONSTRAINT jobtrace_applicant_profile_start_mode_check CHECK ((start_mode = ANY (ARRAY[''::text, 'asap'::text, 'date'::text])))
);

CREATE TABLE jobs.jobtrace_application_contacts (
    application_id uuid NOT NULL,
    contact_id uuid NOT NULL
);

CREATE TABLE jobs.jobtrace_application_discovery (
    application_id uuid NOT NULL,
    discovery_id uuid NOT NULL,
    matched_job_id uuid,
    matched_at timestamp with time zone
);

CREATE TABLE jobs.jobtrace_application_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    from_status text DEFAULT ''::text NOT NULL,
    to_status text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    extension_token_id uuid,
    CONSTRAINT jobtrace_application_events_kind_check CHECK ((kind = ANY (ARRAY['status_change'::text, 'stage_change'::text, 'note'::text, 'call'::text, 'outreach'::text, 'milestone'::text, 'reminder'::text, 'kit_built'::text, 'email'::text])))
);

CREATE TABLE jobs.jobtrace_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    job_id uuid,
    status text DEFAULT 'saved'::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    resume_id uuid,
    resume_variant_id uuid,
    job_title text DEFAULT ''::text NOT NULL,
    job_company text DEFAULT ''::text NOT NULL,
    applied_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cover_letter_id uuid,
    kit_ready boolean DEFAULT false NOT NULL,
    apply_method text DEFAULT 'external'::text NOT NULL,
    answers_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    source_url text DEFAULT ''::text NOT NULL,
    canonical_url text DEFAULT ''::text NOT NULL,
    ats_provider text DEFAULT ''::text NOT NULL,
    ats_tenant text DEFAULT ''::text NOT NULL,
    external_job_id text DEFAULT ''::text NOT NULL,
    capture_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    detection_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_client_event_id text DEFAULT ''::text NOT NULL,
    follow_up_draft jsonb DEFAULT '{}'::jsonb NOT NULL,
    role_id uuid,
    pipeline_activity_at timestamp with time zone,
    accepted_at timestamp with time zone,
    stage_entered_at timestamp with time zone DEFAULT now() NOT NULL,
    interview_session_id uuid,
    erp_job_application_id text,
    employment_type text DEFAULT ''::text NOT NULL,
    contract_type text DEFAULT ''::text NOT NULL,
    work_mode text DEFAULT ''::text NOT NULL,
    comp_min integer,
    comp_max integer,
    comp_currency text DEFAULT ''::text NOT NULL,
    comp_unit text DEFAULT ''::text NOT NULL,
    priority text DEFAULT 'medium'::text NOT NULL,
    lead_source text DEFAULT ''::text NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    next_follow_up_at timestamp with time zone,
    next_action text DEFAULT ''::text NOT NULL,
    snoozed_until timestamp with time zone,
    last_extension_token_id uuid,
    in_progress_started_at timestamp with time zone,
    in_progress_reminded_at timestamp with time zone,
    in_progress_reminder_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT jobtrace_applications_apply_method_check CHECK ((apply_method = ANY (ARRAY['assisted'::text, 'external'::text, 'manual'::text, 'email'::text, 'internal'::text, 'ai'::text]))),
    CONSTRAINT jobtrace_applications_comp_unit_check CHECK ((comp_unit = ANY (ARRAY[''::text, 'hour'::text, 'day'::text, 'week'::text, 'month'::text, 'year'::text]))),
    CONSTRAINT jobtrace_applications_contract_type_check CHECK ((contract_type = ANY (ARRAY[''::text, 'w2'::text, 'c2c'::text, '1099'::text, 'contract_to_hire'::text, 'freelance'::text, 'fractional'::text]))),
    CONSTRAINT jobtrace_applications_employment_type_check CHECK ((employment_type = ANY (ARRAY[''::text, 'full_time'::text, 'part_time'::text, 'contract'::text, 'temporary'::text, 'internship'::text]))),
    CONSTRAINT jobtrace_applications_in_progress_reminder_count_check CHECK ((in_progress_reminder_count >= 0)),
    CONSTRAINT jobtrace_applications_lead_source_check CHECK ((lead_source = ANY (ARRAY[''::text, 'job_board'::text, 'company_site'::text, 'referral'::text, 'recruiter_inbound'::text, 'hiring_post'::text, 'staffing_agency'::text, 'cold_outreach'::text, 'extension'::text, 'ai_apply'::text, 'email_forward'::text, 'other'::text]))),
    CONSTRAINT jobtrace_applications_priority_check CHECK ((priority = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text]))),
    CONSTRAINT jobtrace_applications_status_check CHECK ((status = ANY (ARRAY['tentative'::text, 'saved'::text, 'in_progress'::text, 'applied'::text, 'interviewing'::text, 'offer'::text, 'accepted'::text, 'rejected'::text, 'withdrawn'::text, 'no_response'::text]))),
    CONSTRAINT jobtrace_applications_work_mode_check CHECK ((work_mode = ANY (ARRAY[''::text, 'remote'::text, 'hybrid'::text, 'on_site'::text])))
);

CREATE TABLE jobs.jobtrace_apply_credits (
    profile_id uuid NOT NULL,
    balance integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_apply_credits_balance_check CHECK ((balance >= 0))
);

CREATE TABLE jobs.jobtrace_apply_identity_attempts (
    profile_id uuid NOT NULL,
    attempted_at timestamp with time zone NOT NULL
);

CREATE TABLE jobs.jobtrace_apply_inbox_aliases (
    local_part text NOT NULL,
    profile_id uuid NOT NULL,
    address text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_apply_preferences (
    profile_id uuid NOT NULL,
    titles text[] DEFAULT '{}'::text[] NOT NULL,
    locations text[] DEFAULT '{}'::text[] NOT NULL,
    remote_pref text DEFAULT 'any'::text NOT NULL,
    match_floor integer DEFAULT 60 NOT NULL,
    daily_cap integer DEFAULT 5 NOT NULL,
    sources text[] DEFAULT '{}'::text[] NOT NULL,
    excluded_companies text[] DEFAULT '{}'::text[] NOT NULL,
    autopilot_enabled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    experience_levels text[] DEFAULT '{}'::text[] NOT NULL,
    job_types text[] DEFAULT '{}'::text[] NOT NULL,
    industries text[] DEFAULT '{}'::text[] NOT NULL,
    location_prefs jsonb DEFAULT '[]'::jsonb NOT NULL,
    radius_km integer,
    min_salary integer,
    salary_currency text DEFAULT 'USD'::text NOT NULL,
    contract_types text[] DEFAULT '{}'::text[] NOT NULL,
    min_hourly_rate integer,
    weekly_goal integer DEFAULT 10 NOT NULL,
    CONSTRAINT jobtrace_apply_preferences_daily_cap_check CHECK (((daily_cap >= 0) AND (daily_cap <= 50))),
    CONSTRAINT jobtrace_apply_preferences_location_prefs_check CHECK (((jsonb_typeof(location_prefs) = 'array'::text) AND (jsonb_array_length(location_prefs) <= 10))),
    CONSTRAINT jobtrace_apply_preferences_match_floor_check CHECK (((match_floor >= 0) AND (match_floor <= 100))),
    CONSTRAINT jobtrace_apply_preferences_min_hourly_rate_check CHECK (((min_hourly_rate IS NULL) OR (min_hourly_rate >= 0))),
    CONSTRAINT jobtrace_apply_preferences_min_salary_check CHECK (((min_salary IS NULL) OR ((min_salary >= 0) AND (min_salary <= 10000000)))),
    CONSTRAINT jobtrace_apply_preferences_radius_km_check CHECK (((radius_km IS NULL) OR ((radius_km >= 10) AND (radius_km <= 200)))),
    CONSTRAINT jobtrace_apply_preferences_remote_pref_check CHECK ((remote_pref = ANY (ARRAY['any'::text, 'remote'::text, 'onsite'::text, 'hybrid'::text]))),
    CONSTRAINT jobtrace_apply_preferences_weekly_goal_check CHECK (((weekly_goal >= 1) AND (weekly_goal <= 200)))
);

CREATE TABLE jobs.jobtrace_autopilot_runs (
    profile_id uuid NOT NULL,
    state text DEFAULT 'idle'::text NOT NULL,
    started_at timestamp with time zone,
    last_run_at timestamp with time zone,
    candidates integer DEFAULT 0 NOT NULL,
    queued integer DEFAULT 0 NOT NULL,
    runs integer DEFAULT 0 NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_autopilot_runs_candidates_check CHECK ((candidates >= 0)),
    CONSTRAINT jobtrace_autopilot_runs_queued_check CHECK ((queued >= 0)),
    CONSTRAINT jobtrace_autopilot_runs_runs_check CHECK ((runs >= 0)),
    CONSTRAINT jobtrace_autopilot_runs_state_check CHECK ((state = ANY (ARRAY['idle'::text, 'running'::text, 'paused'::text, 'failed'::text])))
);

CREATE TABLE jobs.jobtrace_companies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    ats_provider text NOT NULL,
    board_token text NOT NULL,
    poll_enabled boolean DEFAULT true NOT NULL,
    last_polled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    auto_created boolean DEFAULT false NOT NULL,
    logo_url text DEFAULT ''::text NOT NULL,
    last_attempted_at timestamp with time zone,
    last_poll_status text,
    last_error text,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    canonical_company_id uuid,
    domain text DEFAULT ''::text NOT NULL,
    logo_source text DEFAULT ''::text NOT NULL,
    logo_fetched_at timestamp with time zone,
    logo_attempts integer DEFAULT 0 NOT NULL,
    logo_next_attempt_at timestamp with time zone,
    discovered_from text DEFAULT ''::text NOT NULL,
    careers_url text DEFAULT ''::text NOT NULL,
    http_etag text DEFAULT ''::text NOT NULL,
    http_last_modified text DEFAULT ''::text NOT NULL,
    last_unchanged_at timestamp with time zone,
    last_updated_jobs_count integer DEFAULT 0 NOT NULL,
    last_listing_complete boolean,
    CONSTRAINT jobtrace_companies_ats_provider_check CHECK ((ats_provider = ANY (ARRAY['greenhouse'::text, 'lever'::text, 'ashby'::text, 'workable'::text, 'recruitee'::text, 'smartrecruiters'::text, 'workday'::text, 'rippling'::text, 'gem'::text, 'breezy'::text, 'personio'::text, 'bamboohr'::text, 'eightfold'::text, 'oraclehcm'::text, 'amazon'::text, 'atlassian'::text, 'successfactors'::text, 'pinpoint'::text, 'teamtailor'::text, 'dover'::text, 'jazzhr'::text, 'jobvite'::text, 'comeet'::text, 'icims'::text, 'phenom'::text, 'taleo'::text, 'career_jsonld'::text, 'oorwin'::text, 'bullhorn'::text, 'manual'::text, 'extension'::text, 'arbeitnow'::text, 'jobicy'::text, 'remoteok'::text, 'himalayas'::text, 'weworkremotely'::text, 'remotely'::text, 'usajobs'::text, 'remotive'::text, 'workingnomads'::text, 'hn_whoishiring'::text, 'hn_jobs'::text, 'simplify_newgrad'::text, 'simplify_internships'::text, 'landingjobs'::text, 'jobspresso'::text, 'adzuna'::text, 'jooble'::text, 'reed'::text, 'findwork'::text, 'themuse'::text, 'builtin'::text, 'golangcafe'::text, 'pythonjobs'::text, 'devitjobs'::text, 'yc_jobs'::text, 'fourdayweek'::text, 'serpapi'::text, 'jsearch'::text])))
);

CREATE TABLE jobs.jobtrace_bookmarks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    job_id uuid NOT NULL,
    collection text DEFAULT 'Shortlist'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    priority smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_bookmarks_priority_check CHECK (((priority >= 0) AND (priority <= 3)))
);

CREATE TABLE jobs.jobtrace_company_discovery (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_key text NOT NULL,
    company_name text NOT NULL,
    website_url text DEFAULT ''::text NOT NULL,
    board_id uuid,
    state text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_until timestamp with time zone,
    claim_token uuid,
    last_error text DEFAULT ''::text NOT NULL,
    last_checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    manual_requested boolean DEFAULT false NOT NULL,
    CONSTRAINT jobtrace_company_discovery_state_check CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'watching'::text, 'needs_website'::text, 'retry'::text, 'paused'::text, 'unsupported'::text])))
);

CREATE TABLE jobs.jobtrace_company_intel (
    company_id uuid NOT NULL,
    active_jobs integer DEFAULT 0 NOT NULL,
    new_jobs_30d integer DEFAULT 0 NOT NULL,
    comp_p25 integer,
    comp_p75 integer,
    comp_samples integer DEFAULT 0 NOT NULL,
    repost_ratio numeric(5,2) DEFAULT 0 NOT NULL,
    top_skills text[] DEFAULT '{}'::text[] NOT NULL,
    departments jsonb DEFAULT '{}'::jsonb NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_company_suggestions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    company_name text NOT NULL,
    careers_url text NOT NULL,
    detected_provider text DEFAULT ''::text NOT NULL,
    detected_token text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    promoted_company_id uuid,
    live_job_count integer DEFAULT 0 NOT NULL,
    discovery_summary text DEFAULT ''::text NOT NULL,
    CONSTRAINT jobtrace_company_suggestions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'duplicate'::text])))
);

CREATE TABLE jobs.jobtrace_company_watches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    company_id uuid NOT NULL,
    role_categories text[] DEFAULT '{}'::text[] NOT NULL,
    remote_only boolean DEFAULT false NOT NULL,
    keyword text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    last_notified_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_contact_touches (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    profile_id uuid NOT NULL,
    contact_id uuid NOT NULL,
    application_id uuid,
    channel text DEFAULT 'email'::text NOT NULL,
    direction text DEFAULT 'outbound'::text NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    follow_up_at timestamp with time zone,
    CONSTRAINT jobtrace_contact_touches_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'linkedin'::text, 'call'::text, 'meeting'::text, 'other'::text]))),
    CONSTRAINT jobtrace_contact_touches_direction_check CHECK ((direction = ANY (ARRAY['outbound'::text, 'inbound'::text])))
);

CREATE TABLE jobs.jobtrace_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    company_id uuid,
    company_name text DEFAULT ''::text NOT NULL,
    full_name text NOT NULL,
    role text DEFAULT ''::text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    linkedin_url text DEFAULT ''::text NOT NULL,
    relationship text DEFAULT 'unknown'::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    lead_status text DEFAULT 'new'::text NOT NULL,
    next_follow_up_at timestamp with time zone,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT jobtrace_contacts_lead_status_check CHECK ((lead_status = ANY (ARRAY['new'::text, 'reached_out'::text, 'replied'::text, 'referred'::text, 'active'::text, 'cold'::text]))),
    CONSTRAINT jobtrace_contacts_relationship_check CHECK ((relationship = ANY (ARRAY['unknown'::text, 'recruiter'::text, 'hiring_manager'::text, 'referral'::text, 'colleague'::text, 'alum'::text, 'friend'::text, 'staffing_agency'::text, 'founder'::text]))),
    CONSTRAINT jobtrace_contacts_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'import'::text, 'mail_thread'::text, 'interview_event'::text, 'extension'::text, 'linkedin'::text])))
);

CREATE TABLE jobs.jobtrace_cover_letters (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    job_id uuid,
    title text DEFAULT ''::text NOT NULL,
    job_title text DEFAULT ''::text NOT NULL,
    job_company text DEFAULT ''::text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    tone text DEFAULT 'professional'::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_cover_letters_source_check CHECK ((source = ANY (ARRAY['ai'::text, 'manual'::text])))
);

CREATE TABLE jobs.jobtrace_credit_ledger (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    profile_id uuid NOT NULL,
    delta integer NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    ref_id text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_dedupe_exclusions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id_a uuid NOT NULL,
    job_id_b uuid NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    created_by text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_dedupe_exclusions_order_check CHECK ((job_id_a < job_id_b))
);

CREATE TABLE jobs.jobtrace_device_notes (
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    subject text DEFAULT ''::text NOT NULL,
    body jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_device_notes_body_check CHECK (((jsonb_typeof(body) = 'object'::text) AND (octet_length((body)::text) <= 163840))),
    CONSTRAINT jobtrace_device_notes_kind_check CHECK ((kind = ANY (ARRAY['role_note'::text, 'interview_pad'::text]))),
    CONSTRAINT jobtrace_device_notes_subject_check CHECK ((((kind = 'interview_pad'::text) AND (subject = ''::text)) OR ((kind = 'role_note'::text) AND (subject ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text))))
);

CREATE TABLE jobs.jobtrace_discovery_observations (
    discovery_id uuid NOT NULL,
    source text NOT NULL,
    sample_url text DEFAULT ''::text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_email_apply_operations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    job_id uuid,
    state text DEFAULT 'pending'::text NOT NULL,
    idempotency_key text NOT NULL,
    from_address text NOT NULL,
    to_address text NOT NULL,
    subject text NOT NULL,
    body_text text DEFAULT ''::text NOT NULL,
    body_html text DEFAULT ''::text NOT NULL,
    attachment_filename text DEFAULT ''::text NOT NULL,
    attachment_content_type text DEFAULT ''::text CONSTRAINT jobtrace_email_apply_operation_attachment_content_type_not_null NOT NULL,
    attachment_content bytea,
    job_title text DEFAULT ''::text NOT NULL,
    job_company text DEFAULT ''::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token text DEFAULT ''::text NOT NULL,
    lease_expires_at timestamp with time zone,
    provider_id text DEFAULT ''::text NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_email_apply_operations_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT jobtrace_email_apply_operations_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'completed'::text, 'needs_review'::text])))
);

CREATE TABLE jobs.jobtrace_email_apply_resolution_audit (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    operation_id uuid NOT NULL,
    application_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    actor_profile_id uuid,
    actor_was_admin boolean DEFAULT false NOT NULL,
    resolution text NOT NULL,
    provider_id text DEFAULT ''::text NOT NULL,
    note text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_email_apply_resolution_audit_resolution_check CHECK ((resolution = ANY (ARRAY['confirmed_sent'::text, 'confirmed_not_sent'::text])))
);

CREATE TABLE jobs.jobtrace_email_forward_outbox (
    message_id bigint NOT NULL,
    profile_id uuid NOT NULL,
    to_address text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token text DEFAULT ''::text NOT NULL,
    lease_expires_at timestamp with time zone,
    provider_id text DEFAULT ''::text NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_email_forward_outbox_attempts_check CHECK ((attempts >= 0))
);

CREATE TABLE jobs.jobtrace_email_messages (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    thread_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    direction text NOT NULL,
    provider_id text DEFAULT ''::text NOT NULL,
    from_address text DEFAULT ''::text NOT NULL,
    to_addresses text[] DEFAULT '{}'::text[] NOT NULL,
    subject text DEFAULT ''::text NOT NULL,
    body_text text DEFAULT ''::text NOT NULL,
    body_html text DEFAULT ''::text NOT NULL,
    raw_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    read_at timestamp with time zone,
    sender_verified boolean DEFAULT false NOT NULL,
    CONSTRAINT jobtrace_email_messages_direction_check CHECK ((direction = ANY (ARRAY['inbound'::text, 'outbound'::text])))
);

CREATE TABLE jobs.jobtrace_email_threads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    application_id uuid,
    job_id uuid,
    subject text DEFAULT ''::text NOT NULL,
    counterpart text DEFAULT ''::text NOT NULL,
    last_message_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    deleted_at timestamp with time zone,
    user_label text,
    starred_at timestamp with time zone,
    snoozed_until timestamp with time zone
);

CREATE TABLE jobs.jobtrace_events (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    job_id uuid NOT NULL,
    kind text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT jobtrace_events_kind_check CHECK ((kind = ANY (ARRAY['first_seen'::text, 'updated'::text, 'reposted'::text, 'disappeared'::text, 'resurrected'::text])))
);

CREATE TABLE jobs.jobtrace_extension_pairing_codes (
    code_hash text NOT NULL,
    profile_id uuid NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    scopes text[] NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    redeemed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_extension_pairing_codes_code_hash_check CHECK ((length(code_hash) = 64)),
    CONSTRAINT jobtrace_extension_pairing_codes_scopes_check CHECK ((cardinality(scopes) > 0))
);

CREATE TABLE jobs.jobtrace_extension_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    name text NOT NULL,
    token_hash text NOT NULL,
    token_prefix text NOT NULL,
    scopes text[] DEFAULT ARRAY['applications:read'::text, 'applications:write'::text, 'vault:read'::text] NOT NULL,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone DEFAULT (now() + '180 days'::interval) NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    client_version text DEFAULT ''::text NOT NULL,
    client_build text DEFAULT ''::text NOT NULL,
    rotated_at timestamp with time zone,
    replaced_by uuid,
    CONSTRAINT jobtrace_extension_tokens_client_build_check CHECK ((client_build = ANY (ARRAY[''::text, 'store'::text, 'dev'::text, 'workspace'::text, 'worker'::text]))),
    CONSTRAINT jobtrace_extension_tokens_client_version_check CHECK ((length(client_version) <= 32)),
    CONSTRAINT jobtrace_extension_tokens_token_hash_check CHECK ((length(token_hash) = 64))
);

CREATE TABLE jobs.jobtrace_fit_resume_activity (
    resume_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    last_used_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_forwarded_applications (
    profile_id uuid NOT NULL,
    fingerprint text NOT NULL,
    application_id uuid NOT NULL
);

CREATE TABLE jobs.jobtrace_imports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    url text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    owner_profile_id uuid,
    job_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL
);

CREATE TABLE jobs.jobtrace_ingest_settings (
    id boolean DEFAULT true NOT NULL,
    market text DEFAULT 'global'::text NOT NULL,
    role_categories text[] DEFAULT ARRAY['software'::text, 'frontend'::text, 'backend'::text, 'fullstack'::text, 'mobile'::text, 'data'::text, 'ai'::text, 'devops'::text, 'security'::text, 'qa'::text, 'it_ops'::text, 'architect'::text, 'leadership'::text] NOT NULL,
    auto_discover_boards boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT jobtrace_ingest_settings_categories_check CHECK (((cardinality(role_categories) >= 1) AND (role_categories <@ ARRAY['software'::text, 'frontend'::text, 'backend'::text, 'fullstack'::text, 'mobile'::text, 'data'::text, 'ai'::text, 'devops'::text, 'security'::text, 'qa'::text, 'it_ops'::text, 'architect'::text, 'leadership'::text]))),
    CONSTRAINT jobtrace_ingest_settings_market_check CHECK ((market = ANY (ARRAY['us'::text, 'global'::text]))),
    CONSTRAINT jobtrace_ingest_settings_singleton CHECK (id)
);

CREATE TABLE jobs.jobtrace_interview_event_reminders (
    event_id uuid NOT NULL,
    reminder_key text NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_expires_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token uuid,
    delivered_at timestamp with time zone,
    in_app_delivered_at timestamp with time zone,
    email_delivered_at timestamp with time zone,
    attempt_count integer DEFAULT 0 NOT NULL,
    last_error text DEFAULT ''::text NOT NULL
);

CREATE TABLE jobs.jobtrace_interview_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    source_message_id bigint NOT NULL,
    thread_id uuid NOT NULL,
    application_id uuid,
    job_id uuid,
    status text DEFAULT 'action_required'::text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    counterpart text DEFAULT ''::text NOT NULL,
    summary text DEFAULT ''::text NOT NULL,
    confidence integer DEFAULT 0 NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    timezone text DEFAULT ''::text NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    action_url text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_interview_events_check CHECK (((ends_at IS NULL) OR (starts_at IS NOT NULL))),
    CONSTRAINT jobtrace_interview_events_check1 CHECK (((ends_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT jobtrace_interview_events_check2 CHECK (((status <> 'scheduled'::text) OR (starts_at IS NOT NULL))),
    CONSTRAINT jobtrace_interview_events_confidence_check CHECK (((confidence >= 0) AND (confidence <= 100))),
    CONSTRAINT jobtrace_interview_events_status_check CHECK ((status = ANY (ARRAY['action_required'::text, 'scheduled'::text, 'completed'::text, 'dismissed'::text])))
);

CREATE TABLE jobs.jobtrace_interview_prep_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    application_id uuid NOT NULL,
    round_name text DEFAULT 'Interview Round'::text NOT NULL,
    round_type text DEFAULT 'technical'::text NOT NULL,
    scheduled_at timestamp with time zone,
    interviewers text DEFAULT ''::text NOT NULL,
    questions_asked text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    rating smallint,
    outcome text DEFAULT 'upcoming'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    prep_checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    thank_you_sent_at timestamp with time zone,
    recommended_problem_ids text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT jobtrace_interview_prep_notes_outcome_check CHECK ((outcome = ANY (ARRAY['upcoming'::text, 'pending'::text, 'passed'::text, 'mixed'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT jobtrace_interview_prep_notes_rating_check CHECK (((rating IS NULL) OR ((rating >= 1) AND (rating <= 5)))),
    CONSTRAINT jobtrace_interview_prep_notes_round_type_check CHECK ((round_type = ANY (ARRAY['recruiter'::text, 'technical'::text, 'system_design'::text, 'behavioral'::text, 'hiring_manager'::text, 'onsite'::text, 'final'::text, 'other'::text])))
);

CREATE TABLE jobs.jobtrace_job_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    reason text NOT NULL,
    details text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_job_reports_details_check CHECK ((length(details) <= 1000)),
    CONSTRAINT jobtrace_job_reports_reason_check CHECK ((reason = ANY (ARRAY['closed'::text, 'ghost'::text, 'scam'::text, 'misleading'::text, 'duplicate'::text, 'other'::text])))
);

CREATE TABLE jobs.jobtrace_job_sources (
    id bigint NOT NULL,
    canonical_job_id uuid NOT NULL,
    source_job_id uuid NOT NULL,
    source text NOT NULL,
    company_name text DEFAULT ''::text NOT NULL,
    external_id text DEFAULT ''::text NOT NULL,
    apply_url text DEFAULT ''::text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    external_id text NOT NULL,
    title text NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    remote boolean DEFAULT false NOT NULL,
    department text DEFAULT ''::text NOT NULL,
    apply_url text DEFAULT ''::text NOT NULL,
    content_hash text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    ghost_score integer DEFAULT 0 NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    disappeared_at timestamp with time zone,
    description text DEFAULT ''::text NOT NULL,
    apply_email text DEFAULT ''::text NOT NULL,
    hidden boolean DEFAULT false NOT NULL,
    moderation_reason text,
    posted_at timestamp with time zone,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    role text DEFAULT ''::text NOT NULL,
    latitude double precision,
    longitude double precision,
    geocoded_at timestamp with time zone,
    geocode_status text DEFAULT ''::text NOT NULL,
    comp_min integer,
    comp_max integer,
    comp_currency text DEFAULT ''::text NOT NULL,
    comp_unit text DEFAULT ''::text NOT NULL,
    comp_source text DEFAULT ''::text NOT NULL,
    work_mode text DEFAULT ''::text NOT NULL,
    employment_type text DEFAULT ''::text NOT NULL,
    seniority text DEFAULT ''::text NOT NULL,
    salary_min integer,
    salary_max integer,
    salary_currency text DEFAULT ''::text NOT NULL,
    sponsorship boolean,
    benefits text[] DEFAULT '{}'::text[] NOT NULL,
    industry text DEFAULT ''::text NOT NULL,
    company_size text DEFAULT ''::text NOT NULL,
    application_channel text DEFAULT ''::text NOT NULL,
    screening_questions jsonb DEFAULT '[]'::jsonb NOT NULL,
    country text DEFAULT ''::text NOT NULL,
    role_category text DEFAULT ''::text NOT NULL,
    canonical_job_id uuid,
    is_canonical boolean DEFAULT true NOT NULL,
    dedupe_fingerprint text DEFAULT ''::text NOT NULL,
    canonical_apply_url text DEFAULT ''::text NOT NULL,
    source_priority integer DEFAULT 50 NOT NULL,
    sponsorship_details text DEFAULT ''::text NOT NULL,
    owner_profile_id uuid,
    contract_type text DEFAULT ''::text NOT NULL,
    risk_flags text[] DEFAULT '{}'::text[] NOT NULL,
    link_out boolean DEFAULT false NOT NULL,
    link_out_url text DEFAULT ''::text NOT NULL,
    work_restrictions text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT jobtrace_jobs_application_channel_check CHECK ((application_channel = ANY (ARRAY[''::text, 'internal'::text, 'email'::text, 'external'::text]))),
    CONSTRAINT jobtrace_jobs_contract_type_check CHECK ((contract_type = ANY (ARRAY[''::text, 'w2'::text, 'c2c'::text, '1099'::text, 'contract_to_hire'::text, 'freelance'::text, 'fractional'::text]))),
    CONSTRAINT jobtrace_jobs_employment_type_check CHECK ((employment_type = ANY (ARRAY[''::text, 'full_time'::text, 'part_time'::text, 'contract'::text, 'temporary'::text, 'internship'::text]))),
    CONSTRAINT jobtrace_jobs_geocode_status_check CHECK ((geocode_status = ANY (ARRAY[''::text, 'ok'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT jobtrace_jobs_ghost_score_check CHECK (((ghost_score >= 0) AND (ghost_score <= 100))),
    CONSTRAINT jobtrace_jobs_lat_lng_pair_check CHECK ((((latitude IS NULL) AND (longitude IS NULL)) OR ((latitude IS NOT NULL) AND (longitude IS NOT NULL) AND ((latitude >= ('-90'::integer)::double precision) AND (latitude <= (90)::double precision)) AND ((longitude >= ('-180'::integer)::double precision) AND (longitude <= (180)::double precision))))),
    CONSTRAINT jobtrace_jobs_risk_flags_check CHECK (((cardinality(risk_flags) <= 16) AND (length(link_out_url) <= 2048))),
    CONSTRAINT jobtrace_jobs_role_category_check CHECK ((role_category = ANY (ARRAY[''::text, 'other'::text, 'software'::text, 'frontend'::text, 'backend'::text, 'fullstack'::text, 'mobile'::text, 'data'::text, 'ai'::text, 'devops'::text, 'security'::text, 'qa'::text, 'it_ops'::text, 'architect'::text, 'leadership'::text]))),
    CONSTRAINT jobtrace_jobs_salary_check CHECK ((((salary_min IS NULL) OR (salary_min >= 0)) AND ((salary_max IS NULL) OR (salary_max >= 0)) AND ((salary_min IS NULL) OR (salary_max IS NULL) OR (salary_min <= salary_max)))),
    CONSTRAINT jobtrace_jobs_screening_questions_check CHECK ((jsonb_typeof(screening_questions) = 'array'::text)),
    CONSTRAINT jobtrace_jobs_status_check CHECK ((status = ANY (ARRAY['active'::text, 'gone'::text, 'unverified'::text]))),
    CONSTRAINT jobtrace_jobs_work_mode_check CHECK ((work_mode = ANY (ARRAY[''::text, 'remote'::text, 'hybrid'::text, 'on_site'::text])))
);

CREATE TABLE jobs.jobtrace_mail_forward_settings (
    profile_id uuid NOT NULL,
    forward_all boolean DEFAULT true NOT NULL,
    labels text[] DEFAULT '{}'::text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    signature text DEFAULT ''::text NOT NULL
);

CREATE TABLE jobs.jobtrace_match_scores (
    resume_id uuid NOT NULL,
    job_id uuid NOT NULL,
    score integer DEFAULT 0 NOT NULL,
    skill_score integer DEFAULT 0 NOT NULL,
    role_score integer DEFAULT 0 NOT NULL,
    verdict text DEFAULT ''::text NOT NULL,
    confidence text DEFAULT ''::text NOT NULL,
    requirement_count integer DEFAULT 0 NOT NULL,
    matched_skills text[] DEFAULT '{}'::text[] NOT NULL,
    missing_skills text[] DEFAULT '{}'::text[] NOT NULL,
    scored_at timestamp with time zone DEFAULT now() NOT NULL,
    vector_score integer DEFAULT 0 NOT NULL,
    scorer_version text DEFAULT ''::text NOT NULL,
    CONSTRAINT jobtrace_match_scores_requirement_count_check CHECK ((requirement_count >= 0)),
    CONSTRAINT jobtrace_match_scores_role_score_check CHECK (((role_score >= 0) AND (role_score <= 100))),
    CONSTRAINT jobtrace_match_scores_score_check CHECK (((score >= 0) AND (score <= 100))),
    CONSTRAINT jobtrace_match_scores_scorer_version_check CHECK ((length(scorer_version) <= 40)),
    CONSTRAINT jobtrace_match_scores_skill_score_check CHECK (((skill_score >= 0) AND (skill_score <= 100))),
    CONSTRAINT jobtrace_match_scores_vector_score_check CHECK (((vector_score >= 0) AND (vector_score <= 100)))
);

CREATE TABLE jobs.jobtrace_mock_interview_turns (
    interview_id uuid NOT NULL,
    "position" integer NOT NULL,
    category text DEFAULT 'general'::text NOT NULL,
    question text NOT NULL,
    rationale text DEFAULT ''::text NOT NULL,
    star_guidance text DEFAULT ''::text NOT NULL,
    sample_answer text DEFAULT ''::text NOT NULL,
    answer text DEFAULT ''::text NOT NULL,
    feedback jsonb,
    score integer,
    answered_at timestamp with time zone,
    CONSTRAINT jobtrace_mock_interview_turns_answer_check CHECK ((length(answer) <= 8000)),
    CONSTRAINT jobtrace_mock_interview_turns_position_check CHECK ((("position" >= 1) AND ("position" <= 20))),
    CONSTRAINT jobtrace_mock_interview_turns_question_check CHECK (((length(question) >= 1) AND (length(question) <= 2000))),
    CONSTRAINT jobtrace_mock_interview_turns_score_check CHECK (((score >= 0) AND (score <= 100)))
);

CREATE TABLE jobs.jobtrace_mock_interviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    application_id uuid,
    job_id uuid,
    resume_id uuid,
    title text DEFAULT ''::text NOT NULL,
    company text DEFAULT ''::text NOT NULL,
    job_description text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'template'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    score integer,
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT jobtrace_mock_interviews_company_check CHECK ((length(company) <= 200)),
    CONSTRAINT jobtrace_mock_interviews_job_description_check CHECK ((length(job_description) <= 20000)),
    CONSTRAINT jobtrace_mock_interviews_score_check CHECK (((score >= 0) AND (score <= 100))),
    CONSTRAINT jobtrace_mock_interviews_source_check CHECK ((source = ANY (ARRAY['ai'::text, 'template'::text]))),
    CONSTRAINT jobtrace_mock_interviews_status_check CHECK ((status = ANY (ARRAY['active'::text, 'completed'::text]))),
    CONSTRAINT jobtrace_mock_interviews_title_check CHECK ((length(title) <= 200))
);

CREATE TABLE jobs.jobtrace_mutes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    target_id uuid,
    target_value text DEFAULT ''::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reason_code text DEFAULT ''::text NOT NULL,
    CONSTRAINT jobtrace_mutes_kind_check CHECK ((kind = ANY (ARRAY['job'::text, 'company'::text, 'keyword'::text]))),
    CONSTRAINT jobtrace_mutes_reason_code_check CHECK ((reason_code = ANY (ARRAY[''::text, 'seniority'::text, 'location'::text, 'pay'::text, 'role'::text, 'company'::text, 'not_interested'::text])))
);

CREATE TABLE jobs.jobtrace_notifications (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    profile_id uuid NOT NULL,
    kind text DEFAULT 'info'::text NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    job_id uuid,
    application_id uuid,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_oauth_clients (
    client_id text NOT NULL,
    client_name text NOT NULL,
    redirect_uris text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_oauth_clients_client_name_check CHECK (((char_length(client_name) >= 1) AND (char_length(client_name) <= 100))),
    CONSTRAINT jobtrace_oauth_clients_redirect_uris_check CHECK (((cardinality(redirect_uris) >= 1) AND (cardinality(redirect_uris) <= 5)))
);

CREATE TABLE jobs.jobtrace_oauth_codes (
    code_hash text NOT NULL,
    client_id text NOT NULL,
    profile_id uuid NOT NULL,
    redirect_uri text NOT NULL,
    code_challenge text NOT NULL,
    scope text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_oauth_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text NOT NULL,
    profile_id uuid NOT NULL,
    access_hash text NOT NULL,
    refresh_hash text,
    scope text NOT NULL,
    access_expires_at timestamp with time zone NOT NULL,
    refresh_expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    last_used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_observations (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    job_id uuid NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    content_hash text DEFAULT ''::text NOT NULL,
    raw jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE jobs.jobtrace_offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    application_id uuid,
    company_name text NOT NULL,
    role_title text NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    base_salary integer DEFAULT 0 NOT NULL,
    annual_bonus_pct numeric(5,2) DEFAULT 0 NOT NULL,
    sign_on_bonus integer DEFAULT 0 NOT NULL,
    equity_total integer DEFAULT 0 NOT NULL,
    equity_vest_years smallint DEFAULT 4 NOT NULL,
    benefits_annual integer DEFAULT 0 NOT NULL,
    pto_days smallint DEFAULT 20 NOT NULL,
    remote boolean DEFAULT false NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_offers_annual_bonus_pct_check CHECK (((annual_bonus_pct >= (0)::numeric) AND (annual_bonus_pct <= (500)::numeric))),
    CONSTRAINT jobtrace_offers_base_salary_check CHECK ((base_salary >= 0)),
    CONSTRAINT jobtrace_offers_benefits_annual_check CHECK ((benefits_annual >= 0)),
    CONSTRAINT jobtrace_offers_equity_total_check CHECK ((equity_total >= 0)),
    CONSTRAINT jobtrace_offers_equity_vest_years_check CHECK (((equity_vest_years >= 1) AND (equity_vest_years <= 10))),
    CONSTRAINT jobtrace_offers_pto_days_check CHECK (((pto_days >= 0) AND (pto_days <= 365))),
    CONSTRAINT jobtrace_offers_sign_on_bonus_check CHECK ((sign_on_bonus >= 0)),
    CONSTRAINT jobtrace_offers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'negotiating'::text, 'accepted'::text, 'declined'::text, 'expired'::text])))
);

CREATE TABLE jobs.jobtrace_pipeline_policy (
    profile_id uuid NOT NULL,
    auto_close boolean DEFAULT true NOT NULL,
    no_response_days integer DEFAULT 60 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_pipeline_policy_no_response_days_check CHECK (((no_response_days >= 14) AND (no_response_days <= 365)))
);

CREATE TABLE jobs.jobtrace_rejection_hits (
    profile_id uuid NOT NULL,
    job_id uuid NOT NULL,
    kind text NOT NULL,
    norm text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_rejection_hits_kind_check CHECK ((kind = ANY (ARRAY['title'::text, 'skill'::text])))
);

CREATE TABLE jobs.jobtrace_rejection_patterns (
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    norm text NOT NULL,
    label text NOT NULL,
    source text DEFAULT 'learned'::text NOT NULL,
    muted boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_rejection_patterns_kind_check CHECK ((kind = ANY (ARRAY['title'::text, 'skill'::text]))),
    CONSTRAINT jobtrace_rejection_patterns_label_check CHECK (((length(label) >= 1) AND (length(label) <= 120))),
    CONSTRAINT jobtrace_rejection_patterns_norm_check CHECK (((length(norm) >= 1) AND (length(norm) <= 120))),
    CONSTRAINT jobtrace_rejection_patterns_source_check CHECK ((source = ANY (ARRAY['learned'::text, 'manual'::text])))
);

CREATE TABLE jobs.jobtrace_review_decisions (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    profile_id uuid NOT NULL,
    job_id uuid NOT NULL,
    decision text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    snooze_until timestamp with time zone,
    CONSTRAINT jobtrace_review_decisions_decision_check CHECK ((decision = ANY (ARRAY['apply'::text, 'skip'::text, 'decline'::text])))
);

CREATE TABLE jobs.jobtrace_salary_history (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    job_id uuid,
    job_key text NOT NULL,
    company_id uuid NOT NULL,
    company_name text NOT NULL,
    title text NOT NULL,
    title_key text NOT NULL,
    role text DEFAULT ''::text NOT NULL,
    location text DEFAULT ''::text NOT NULL,
    country text DEFAULT 'Other'::text NOT NULL,
    work_mode text DEFAULT ''::text NOT NULL,
    employment_type text DEFAULT ''::text NOT NULL,
    seniority text DEFAULT ''::text NOT NULL,
    posted_at timestamp with time zone,
    first_seen_at timestamp with time zone NOT NULL,
    source_min integer,
    source_max integer,
    source_currency text DEFAULT ''::text NOT NULL,
    source_unit text DEFAULT ''::text NOT NULL,
    source text NOT NULL,
    extraction_method text NOT NULL,
    annual_min integer,
    annual_max integer,
    annual_currency text NOT NULL,
    fingerprint text NOT NULL,
    valid_from timestamp with time zone NOT NULL,
    valid_to timestamp with time zone,
    first_observed_at timestamp with time zone NOT NULL,
    last_observed_at timestamp with time zone NOT NULL,
    observation_count integer DEFAULT 1 NOT NULL,
    closed_reason text DEFAULT ''::text NOT NULL,
    CONSTRAINT jobtrace_salary_history_check CHECK ((((annual_min IS NOT NULL) OR (annual_max IS NOT NULL)) AND ((annual_min IS NULL) OR (annual_min > 0)) AND ((annual_max IS NULL) OR (annual_max > 0)) AND ((annual_min IS NULL) OR (annual_max IS NULL) OR (annual_min <= annual_max)))),
    CONSTRAINT jobtrace_salary_history_check1 CHECK (((valid_to IS NULL) OR (valid_to >= valid_from))),
    CONSTRAINT jobtrace_salary_history_check2 CHECK ((last_observed_at >= first_observed_at)),
    CONSTRAINT jobtrace_salary_history_closed_reason_check CHECK ((closed_reason = ANY (ARRAY[''::text, 'changed'::text, 'removed'::text, 'inactive'::text, 'hidden'::text]))),
    CONSTRAINT jobtrace_salary_history_observation_count_check CHECK ((observation_count > 0))
);

CREATE TABLE jobs.jobtrace_saved_search_hits (
    search_id uuid NOT NULL,
    job_id uuid NOT NULL,
    score integer,
    alerted_at timestamp with time zone DEFAULT now() NOT NULL,
    priority_in_app boolean DEFAULT false NOT NULL
);

CREATE TABLE jobs.jobtrace_saved_searches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    name text NOT NULL,
    filter jsonb DEFAULT '{}'::jsonb NOT NULL,
    resume_id uuid,
    match_floor integer DEFAULT 0 NOT NULL,
    channels text[] DEFAULT '{inbox}'::text[] NOT NULL,
    cadence text DEFAULT 'hourly'::text NOT NULL,
    quiet_start integer,
    quiet_end integer,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    daily_cap integer DEFAULT 20 NOT NULL,
    last_alert_at timestamp with time zone,
    cursor_at timestamp with time zone DEFAULT now() NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    feed_token text DEFAULT ''::text NOT NULL,
    webhook_url text DEFAULT ''::text NOT NULL,
    cursor_job_id uuid,
    priority_alerts_enabled_at timestamp with time zone,
    priority_alerts_checked_at timestamp with time zone,
    CONSTRAINT jobtrace_saved_searches_cadence_check CHECK ((cadence = ANY (ARRAY['instant'::text, 'hourly'::text, 'daily'::text, 'off'::text]))),
    CONSTRAINT jobtrace_saved_searches_daily_cap_check CHECK (((daily_cap >= 0) AND (daily_cap <= 200))),
    CONSTRAINT jobtrace_saved_searches_match_floor_check CHECK (((match_floor >= 0) AND (match_floor <= 100))),
    CONSTRAINT jobtrace_saved_searches_quiet_end_check CHECK (((quiet_end IS NULL) OR ((quiet_end >= 0) AND (quiet_end <= 24)))),
    CONSTRAINT jobtrace_saved_searches_quiet_start_check CHECK (((quiet_start IS NULL) OR ((quiet_start >= 0) AND (quiet_start <= 24))))
);

CREATE TABLE jobs.jobtrace_search_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    name text NOT NULL,
    resume_id uuid,
    is_default boolean DEFAULT false NOT NULL,
    paused boolean DEFAULT false NOT NULL,
    targeting jsonb DEFAULT '{}'::jsonb NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_search_roles_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60))),
    CONSTRAINT jobtrace_search_roles_targeting_check CHECK ((jsonb_typeof(targeting) = 'object'::text))
);

CREATE TABLE jobs.jobtrace_site_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    site_key text NOT NULL,
    site_label text DEFAULT ''::text NOT NULL,
    login_url text DEFAULT ''::text NOT NULL,
    username text NOT NULL,
    password_enc bytea NOT NULL,
    status text DEFAULT 'created'::text NOT NULL,
    created_by text DEFAULT 'ai'::text NOT NULL,
    last_used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    login_email text DEFAULT ''::text NOT NULL,
    CONSTRAINT jobtrace_site_accounts_created_by_check CHECK ((created_by = ANY (ARRAY['ai'::text, 'user'::text]))),
    CONSTRAINT jobtrace_site_accounts_site_key_check CHECK (((length(site_key) >= 1) AND (length(site_key) <= 300))),
    CONSTRAINT jobtrace_site_accounts_status_check CHECK ((status = ANY (ARRAY['created'::text, 'verified'::text, 'failed'::text])))
);

CREATE TABLE jobs.jobtrace_source_config (
    source text NOT NULL,
    kind text DEFAULT 'aggregator'::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    fetch_cap integer DEFAULT 50 NOT NULL,
    priority integer DEFAULT 100 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    display_name text DEFAULT ''::text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    homepage_url text DEFAULT ''::text NOT NULL,
    last_polled_at timestamp with time zone,
    last_succeeded_at timestamp with time zone,
    last_error text DEFAULT ''::text NOT NULL,
    last_job_count integer DEFAULT 0 NOT NULL,
    poll_interval_minutes integer DEFAULT 60 NOT NULL,
    last_kept_count integer DEFAULT 0 NOT NULL,
    last_skipped_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT jobtrace_source_config_fetch_cap_check CHECK (((fetch_cap >= 0) AND (fetch_cap <= 50000))),
    CONSTRAINT jobtrace_source_config_kind_check CHECK ((kind = ANY (ARRAY['aggregator'::text, 'ats'::text]))),
    CONSTRAINT jobtrace_source_config_last_job_count_check CHECK ((last_job_count >= 0)),
    CONSTRAINT jobtrace_source_config_poll_interval_check CHECK (((poll_interval_minutes >= 15) AND (poll_interval_minutes <= 10080))),
    CONSTRAINT jobtrace_source_config_yield_check CHECK (((last_kept_count >= 0) AND (last_skipped_count >= 0)))
);

CREATE TABLE jobs.jobtrace_source_health_log (
    id bigint NOT NULL,
    source text NOT NULL,
    fetched_count integer DEFAULT 0 NOT NULL,
    kept_count integer DEFAULT 0 NOT NULL,
    skipped_count integer DEFAULT 0 NOT NULL,
    merged_duplicate_count integer DEFAULT 0 NOT NULL,
    duration_ms integer DEFAULT 0 NOT NULL,
    error_message text DEFAULT ''::text NOT NULL,
    polled_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.jobtrace_telegram_links (
    profile_id uuid NOT NULL,
    chat_id bigint,
    link_code_hash text,
    code_expires_at timestamp with time zone,
    linked_at timestamp with time zone,
    daily_summary boolean DEFAULT true NOT NULL,
    summary_hour smallint DEFAULT 8 NOT NULL,
    last_summary_on date,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_telegram_links_summary_hour_check CHECK (((summary_hour >= 0) AND (summary_hour <= 23)))
);

CREATE TABLE jobs.jobtrace_usage_events (
    id bigint NOT NULL,
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_usage_events_kind_check CHECK ((kind = ANY (ARRAY['kit'::text, 'mock_interview'::text, 'mock_answer'::text, 'follow_up'::text, 'outbound_mail'::text, 'cover_letter_ai'::text, 'answer_ai'::text])))
);

CREATE TABLE jobs.jobtrace_work_search_activities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    client_id text NOT NULL,
    activity_date date NOT NULL,
    category text NOT NULL,
    organization text NOT NULL,
    role_or_topic text DEFAULT ''::text NOT NULL,
    contact_person text DEFAULT ''::text NOT NULL,
    method text DEFAULT 'Online'::text NOT NULL,
    result text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT jobtrace_work_search_activities_activity_date_check CHECK (((activity_date >= '1990-01-01'::date) AND (activity_date <= '2100-12-31'::date))),
    CONSTRAINT jobtrace_work_search_activities_category_check CHECK ((category = ANY (ARRAY['application'::text, 'interview'::text, 'networking'::text, 'job_fair'::text, 'workshop'::text, 'other'::text]))),
    CONSTRAINT jobtrace_work_search_activities_client_id_check CHECK ((client_id ~ '^wsa_[A-Za-z0-9_-]{1,60}$'::text)),
    CONSTRAINT jobtrace_work_search_activities_contact_person_check CHECK ((length(contact_person) <= 200)),
    CONSTRAINT jobtrace_work_search_activities_method_check CHECK ((method = ANY (ARRAY['Online'::text, 'In-person'::text, 'Phone'::text, 'Email'::text, 'Video'::text]))),
    CONSTRAINT jobtrace_work_search_activities_notes_check CHECK ((length(notes) <= 1000)),
    CONSTRAINT jobtrace_work_search_activities_organization_check CHECK ((length(organization) <= 200)),
    CONSTRAINT jobtrace_work_search_activities_result_check CHECK ((length(result) <= 200)),
    CONSTRAINT jobtrace_work_search_activities_role_or_topic_check CHECK ((length(role_or_topic) <= 200))
);

CREATE TABLE jobs.notification_email_outbox (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    profile_id uuid NOT NULL,
    organization_id uuid,
    workspace text NOT NULL,
    event text NOT NULL,
    dedupe_key text NOT NULL,
    to_address text NOT NULL,
    subject text NOT NULL,
    body_text text NOT NULL,
    employer_message_id bigint,
    cadence text NOT NULL,
    scheduled_for timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token text DEFAULT ''::text NOT NULL,
    lease_expires_at timestamp with time zone,
    provider_id text DEFAULT ''::text NOT NULL,
    last_error text DEFAULT ''::text NOT NULL,
    delivered_at timestamp with time zone,
    dead_lettered_at timestamp with time zone,
    suppressed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    list_unsubscribe_url text,
    CONSTRAINT notification_email_outbox_address_check CHECK (((length(btrim(to_address)) >= 3) AND (length(btrim(to_address)) <= 254))),
    CONSTRAINT notification_email_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT notification_email_outbox_body_check CHECK (((length(body_text) >= 1) AND (length(body_text) <= 100000))),
    CONSTRAINT notification_email_outbox_cadence_check CHECK ((cadence = ANY (ARRAY['immediate'::text, 'daily'::text, 'weekly'::text]))),
    CONSTRAINT notification_email_outbox_dedupe_check CHECK (((length(btrim(dedupe_key)) >= 1) AND (length(btrim(dedupe_key)) <= 240))),
    CONSTRAINT notification_email_outbox_delivery_state_check CHECK ((num_nonnulls(delivered_at, dead_lettered_at, suppressed_at) <= 1)),
    CONSTRAINT notification_email_outbox_event_check CHECK (((length(btrim(event)) >= 1) AND (length(btrim(event)) <= 80))),
    CONSTRAINT notification_email_outbox_list_unsubscribe_url_check CHECK (((list_unsubscribe_url IS NULL) OR ((btrim(list_unsubscribe_url) = list_unsubscribe_url) AND ((length(list_unsubscribe_url) >= 12) AND (length(list_unsubscribe_url) <= 2048)) AND ("left"(list_unsubscribe_url, 8) = 'https://'::text)))),
    CONSTRAINT notification_email_outbox_subject_check CHECK (((length(btrim(subject)) >= 1) AND (length(btrim(subject)) <= 240))),
    CONSTRAINT notification_email_outbox_workspace_check CHECK ((workspace = ANY (ARRAY['candidate'::text, 'employer'::text]))),
    CONSTRAINT notification_email_outbox_workspace_org_check CHECK ((((workspace = 'candidate'::text) AND (organization_id IS NULL)) OR ((workspace = 'employer'::text) AND (organization_id IS NOT NULL))))
);

CREATE TABLE jobs.notification_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    organization_id uuid,
    workspace text NOT NULL,
    event text NOT NULL,
    channel text NOT NULL,
    cadence text DEFAULT 'immediate'::text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    quiet_hours_start time without time zone,
    quiet_hours_end time without time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notification_preferences_cadence_check CHECK ((cadence = ANY (ARRAY['immediate'::text, 'daily'::text, 'weekly'::text, 'off'::text]))),
    CONSTRAINT notification_preferences_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text, 'web_push'::text]))),
    CONSTRAINT notification_preferences_workspace_check CHECK ((workspace = ANY (ARRAY['candidate'::text, 'employer'::text]))),
    CONSTRAINT notification_preferences_workspace_org_check CHECK ((((workspace = 'candidate'::text) AND (organization_id IS NULL)) OR ((workspace = 'employer'::text) AND (organization_id IS NOT NULL))))
);

CREATE TABLE jobs.private_follow_ups (
    profile_id uuid NOT NULL,
    revision bigint NOT NULL,
    ciphertext bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT private_follow_ups_ciphertext_check CHECK (((octet_length(ciphertext) >= 29) AND (octet_length(ciphertext) <= 2097180))),
    CONSTRAINT private_follow_ups_revision_check CHECK (((revision >= 1) AND (revision <= '9007199254740991'::bigint)))
);

CREATE TABLE jobs.resend_webhook_events (
    event_id text NOT NULL,
    event_type text DEFAULT ''::text NOT NULL,
    processed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE jobs.resume_ai_cache (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    resume_id uuid NOT NULL,
    owner_profile_id uuid NOT NULL,
    cache_key text NOT NULL,
    operation text NOT NULL,
    provider text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
    CONSTRAINT resume_ai_cache_key_check CHECK ((cache_key ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT resume_ai_cache_operation_check CHECK ((operation = ANY (ARRAY['polish'::text, 'edit'::text, 'redesign'::text, 'customize'::text, 'cover_letter'::text])))
);

CREATE TABLE jobs.resume_chunks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    resume_id uuid NOT NULL,
    ordinal integer NOT NULL,
    section text NOT NULL,
    source_path text NOT NULL,
    content text NOT NULL,
    token_count integer DEFAULT 0 NOT NULL,
    content_hash text NOT NULL,
    embedding double precision[] DEFAULT '{}'::double precision[] NOT NULL,
    embedding_model text DEFAULT ''::text NOT NULL,
    embedding_dimensions integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT resume_chunks_embedding_dimensions_check CHECK ((embedding_dimensions = cardinality(embedding))),
    CONSTRAINT resume_chunks_embedding_metadata_check CHECK ((((embedding_dimensions = 0) AND (embedding_model = ''::text)) OR ((embedding_dimensions > 0) AND (embedding_model <> ''::text)))),
    CONSTRAINT resume_chunks_ordinal_check CHECK ((ordinal >= 0)),
    CONSTRAINT resume_chunks_token_count_check CHECK ((token_count >= 0))
);

CREATE TABLE jobs.resume_hosted_draft_leases (
    resume_id uuid NOT NULL,
    cache_key text NOT NULL,
    lease_id text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT resume_hosted_draft_leases_cache_key_check CHECK ((cache_key ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE jobs.resume_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    resume_id uuid NOT NULL,
    owner_profile_id uuid NOT NULL,
    title text DEFAULT 'My Resume'::text NOT NULL,
    label text DEFAULT 'Saved'::text NOT NULL,
    kind text DEFAULT 'save'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT resume_snapshots_kind_check CHECK ((kind = ANY (ARRAY['manual'::text, 'save'::text, 'restore'::text, 'ai'::text, 'import'::text])))
);

CREATE TABLE jobs.resume_upload_usage (
    owner_profile_id uuid NOT NULL,
    usage_day date NOT NULL,
    bytes_processed bigint NOT NULL,
    attempts integer NOT NULL,
    CONSTRAINT resume_upload_usage_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT resume_upload_usage_bytes_processed_check CHECK ((bytes_processed >= 0))
);

CREATE TABLE jobs.resume_variants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    resume_id uuid NOT NULL,
    owner_profile_id uuid NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    focus text DEFAULT ''::text NOT NULL,
    target_role text DEFAULT ''::text NOT NULL,
    mode text DEFAULT 'rules'::text NOT NULL,
    mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    job_id uuid,
    job_title text DEFAULT ''::text NOT NULL,
    job_company text DEFAULT ''::text NOT NULL,
    base_mapping_version integer,
    base_content_hash text DEFAULT ''::text NOT NULL,
    patch jsonb,
    template_id text DEFAULT ''::text NOT NULL,
    presentation jsonb,
    source_cache_key text DEFAULT ''::text NOT NULL,
    provider text DEFAULT ''::text NOT NULL,
    model text DEFAULT ''::text NOT NULL,
    is_materialized_legacy boolean DEFAULT false NOT NULL,
    CONSTRAINT resume_variants_base_content_hash_check CHECK (((base_content_hash = ''::text) OR (base_content_hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT resume_variants_mode_check CHECK ((mode = ANY (ARRAY['rules'::text, 'ai'::text]))),
    CONSTRAINT resume_variants_patch_object_check CHECK (((patch IS NULL) OR (jsonb_typeof(patch) = 'object'::text))),
    CONSTRAINT resume_variants_presentation_object_check CHECK (((presentation IS NULL) OR (jsonb_typeof(presentation) = 'object'::text))),
    CONSTRAINT resume_variants_source_cache_key_check CHECK (((source_cache_key = ''::text) OR (source_cache_key ~ '^[0-9a-f]{64}$'::text)))
);

CREATE TABLE jobs.resumes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_profile_id uuid NOT NULL,
    title text DEFAULT 'My Resume'::text NOT NULL,
    original_filename text DEFAULT ''::text NOT NULL,
    content_type text DEFAULT ''::text NOT NULL,
    file_bytes bytea,
    raw_text text DEFAULT ''::text NOT NULL,
    mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_public boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    search_vector tsvector GENERATED ALWAYS AS (((setweight(to_tsvector('english'::regconfig, COALESCE(title, ''::text)), 'A'::"char") || setweight(to_tsvector('english'::regconfig, COALESCE(original_filename, ''::text)), 'B'::"char")) || setweight(to_tsvector('english'::regconfig, COALESCE("left"(raw_text, 8000), ''::text)), 'C'::"char"))) STORED,
    file_size_bytes integer DEFAULT 0 NOT NULL,
    file_sha256 text DEFAULT ''::text NOT NULL,
    parse_status text DEFAULT 'ready'::text NOT NULL,
    parse_mode text DEFAULT 'basic'::text NOT NULL,
    parse_error text DEFAULT ''::text NOT NULL,
    mapping_version integer DEFAULT 1 NOT NULL,
    parsed_at timestamp with time zone,
    parse_diagnostics jsonb DEFAULT '{}'::jsonb NOT NULL,
    share_slug text,
    share_enabled boolean DEFAULT false NOT NULL,
    share_views integer DEFAULT 0 NOT NULL,
    original_file_id uuid,
    parse_proposal jsonb,
    deleted_at timestamp with time zone,
    original_file_verified_at timestamp with time zone,
    include_verified_credentials boolean DEFAULT false NOT NULL,
    template_id text DEFAULT 'classic'::text NOT NULL,
    presentation jsonb DEFAULT '{}'::jsonb NOT NULL,
    content_hash text DEFAULT ''::text NOT NULL,
    section_hashes jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT resumes_content_hash_check CHECK (((content_hash = ''::text) OR (content_hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT resumes_file_size_matches_source CHECK ((((file_bytes IS NOT NULL) AND (file_size_bytes = octet_length(file_bytes))) OR ((file_bytes IS NULL) AND ((file_size_bytes = 0) OR ((original_file_id IS NOT NULL) AND (file_size_bytes > 0)))))),
    CONSTRAINT resumes_mapping_version_check CHECK ((mapping_version > 0)),
    CONSTRAINT resumes_parse_diagnostics_object_check CHECK ((jsonb_typeof(parse_diagnostics) = 'object'::text)),
    CONSTRAINT resumes_parse_mode_check CHECK ((parse_mode = ANY (ARRAY['basic'::text, 'python'::text, 'ai'::text, 'hybrid'::text]))),
    CONSTRAINT resumes_parse_proposal_object_check CHECK (((parse_proposal IS NULL) OR (jsonb_typeof(parse_proposal) = 'object'::text))),
    CONSTRAINT resumes_parse_status_check CHECK ((parse_status = ANY (ARRAY['processing'::text, 'ready'::text, 'needs_review'::text, 'failed'::text]))),
    CONSTRAINT resumes_presentation_object_check CHECK ((jsonb_typeof(presentation) = 'object'::text)),
    CONSTRAINT resumes_section_hashes_object_check CHECK ((jsonb_typeof(section_hashes) = 'object'::text))
);



-- === SEQ_OWN ===

ALTER SEQUENCE jobs.jobtrace_ai_apply_starts_id_seq OWNED BY jobs.jobtrace_ai_apply_starts.id;

ALTER SEQUENCE jobs.jobtrace_job_sources_id_seq OWNED BY jobs.jobtrace_job_sources.id;

ALTER SEQUENCE jobs.jobtrace_source_health_log_id_seq OWNED BY jobs.jobtrace_source_health_log.id;

ALTER SEQUENCE jobs.jobtrace_usage_events_id_seq OWNED BY jobs.jobtrace_usage_events.id;



-- === DEFAULTS ===

ALTER TABLE ONLY jobs.jobtrace_ai_apply_starts ALTER COLUMN id SET DEFAULT nextval('jobs.jobtrace_ai_apply_starts_id_seq'::regclass);

ALTER TABLE ONLY jobs.jobtrace_job_sources ALTER COLUMN id SET DEFAULT nextval('jobs.jobtrace_job_sources_id_seq'::regclass);

ALTER TABLE ONLY jobs.jobtrace_source_health_log ALTER COLUMN id SET DEFAULT nextval('jobs.jobtrace_source_health_log_id_seq'::regclass);

ALTER TABLE ONLY jobs.jobtrace_usage_events ALTER COLUMN id SET DEFAULT nextval('jobs.jobtrace_usage_events_id_seq'::regclass);



-- === PKS ===

ALTER TABLE ONLY jobs.companies
    ADD CONSTRAINT companies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.companies
    ADD CONSTRAINT companies_slug_key UNIQUE (slug);

ALTER TABLE ONLY jobs.company_enrichment_queue
    ADD CONSTRAINT company_enrichment_queue_pkey PRIMARY KEY (company_id, source);

ALTER TABLE ONLY jobs.company_events
    ADD CONSTRAINT company_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.company_hiring_snapshots
    ADD CONSTRAINT company_hiring_snapshots_pkey PRIMARY KEY (company_id, snapshot_date);

ALTER TABLE ONLY jobs.company_identifiers
    ADD CONSTRAINT company_identifiers_kind_value_key UNIQUE (kind, value);

ALTER TABLE ONLY jobs.company_identifiers
    ADD CONSTRAINT company_identifiers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.company_opening_stats
    ADD CONSTRAINT company_opening_stats_pkey PRIMARY KEY (company_slug);

ALTER TABLE ONLY jobs.company_openings
    ADD CONSTRAINT company_openings_pkey PRIMARY KEY (company_slug, url);

ALTER TABLE ONLY jobs.company_revisions
    ADD CONSTRAINT company_revisions_company_id_revision_key UNIQUE (company_id, revision);

ALTER TABLE ONLY jobs.company_revisions
    ADD CONSTRAINT company_revisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_applicant_assignments
    ADD CONSTRAINT employer_applicant_assignments_pkey PRIMARY KEY (submission_id);

ALTER TABLE ONLY jobs.employer_applicant_events
    ADD CONSTRAINT employer_applicant_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_applicant_notes
    ADD CONSTRAINT employer_applicant_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissi_posting_id_candidate_profile__key UNIQUE (posting_id, candidate_profile_id);

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_audit_records
    ADD CONSTRAINT employer_audit_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_company_claims
    ADD CONSTRAINT employer_company_claims_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_erp_links
    ADD CONSTRAINT employer_erp_links_pkey PRIMARY KEY (employer_org_id);

ALTER TABLE ONLY jobs.employer_interviews
    ADD CONSTRAINT employer_interviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_job_posting_versions
    ADD CONSTRAINT employer_job_posting_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_job_posting_versions
    ADD CONSTRAINT employer_job_posting_versions_posting_id_version_key UNIQUE (posting_id, version);

ALTER TABLE ONLY jobs.employer_job_postings
    ADD CONSTRAINT employer_job_postings_catalog_job_id_key UNIQUE (catalog_job_id);

ALTER TABLE ONLY jobs.employer_job_postings
    ADD CONSTRAINT employer_job_postings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_memberships
    ADD CONSTRAINT employer_memberships_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_message_threads
    ADD CONSTRAINT employer_message_threads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_message_threads
    ADD CONSTRAINT employer_message_threads_submission_id_key UNIQUE (submission_id);

ALTER TABLE ONLY jobs.employer_messages
    ADD CONSTRAINT employer_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_notifications
    ADD CONSTRAINT employer_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_organizations
    ADD CONSTRAINT employer_organizations_catalog_company_id_key UNIQUE (catalog_company_id);

ALTER TABLE ONLY jobs.employer_organizations
    ADD CONSTRAINT employer_organizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.employer_organizations
    ADD CONSTRAINT employer_organizations_slug_key UNIQUE (slug);

ALTER TABLE ONLY jobs.fx_rates
    ADD CONSTRAINT fx_rates_pkey PRIMARY KEY (currency);

ALTER TABLE ONLY jobs.interview_prep_items
    ADD CONSTRAINT interview_prep_items_pkey PRIMARY KEY (plan_id, skill_id);

ALTER TABLE ONLY jobs.interview_prep_plans
    ADD CONSTRAINT interview_prep_plans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_limits
    ADD CONSTRAINT jobtrace_ai_apply_limits_pkey PRIMARY KEY (mode);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_run_answers
    ADD CONSTRAINT jobtrace_ai_apply_run_answers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_run_answers
    ADD CONSTRAINT jobtrace_ai_apply_run_answers_run_id_question_norm_key UNIQUE (run_id, question_norm);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_runs
    ADD CONSTRAINT jobtrace_ai_apply_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_screenshot_objects
    ADD CONSTRAINT jobtrace_ai_apply_screenshot_objects_pkey PRIMARY KEY (object_key);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_settings
    ADD CONSTRAINT jobtrace_ai_apply_settings_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_site_pacing
    ADD CONSTRAINT jobtrace_ai_apply_site_pacing_pkey PRIMARY KEY (site_key);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_site_policy
    ADD CONSTRAINT jobtrace_ai_apply_site_policy_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_ai_apply_starts
    ADD CONSTRAINT jobtrace_ai_apply_starts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_answer_requests
    ADD CONSTRAINT jobtrace_answer_requests_pkey PRIMARY KEY (profile_id, question_norm);

ALTER TABLE ONLY jobs.jobtrace_answers
    ADD CONSTRAINT jobtrace_answers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_applicant_photos
    ADD CONSTRAINT jobtrace_applicant_photos_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_applicant_profile
    ADD CONSTRAINT jobtrace_applicant_profile_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_application_contacts
    ADD CONSTRAINT jobtrace_application_contacts_pkey PRIMARY KEY (application_id, contact_id);

ALTER TABLE ONLY jobs.jobtrace_application_discovery
    ADD CONSTRAINT jobtrace_application_discovery_pkey PRIMARY KEY (application_id);

ALTER TABLE ONLY jobs.jobtrace_application_events
    ADD CONSTRAINT jobtrace_application_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_profile_id_job_id_key UNIQUE (profile_id, job_id);

ALTER TABLE ONLY jobs.jobtrace_apply_credits
    ADD CONSTRAINT jobtrace_apply_credits_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_apply_identity_attempts
    ADD CONSTRAINT jobtrace_apply_identity_attempts_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_apply_inbox_aliases
    ADD CONSTRAINT jobtrace_apply_inbox_aliases_address_key UNIQUE (address);

ALTER TABLE ONLY jobs.jobtrace_apply_inbox_aliases
    ADD CONSTRAINT jobtrace_apply_inbox_aliases_pkey PRIMARY KEY (local_part);

ALTER TABLE ONLY jobs.jobtrace_apply_preferences
    ADD CONSTRAINT jobtrace_apply_preferences_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_autopilot_runs
    ADD CONSTRAINT jobtrace_autopilot_runs_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_bookmarks
    ADD CONSTRAINT jobtrace_bookmarks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_bookmarks
    ADD CONSTRAINT jobtrace_bookmarks_profile_id_job_id_key UNIQUE (profile_id, job_id);

ALTER TABLE ONLY jobs.jobtrace_companies
    ADD CONSTRAINT jobtrace_companies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_companies
    ADD CONSTRAINT jobtrace_companies_slug_key UNIQUE (slug);

ALTER TABLE ONLY jobs.jobtrace_company_discovery
    ADD CONSTRAINT jobtrace_company_discovery_company_key_key UNIQUE (company_key);

ALTER TABLE ONLY jobs.jobtrace_company_discovery
    ADD CONSTRAINT jobtrace_company_discovery_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_company_intel
    ADD CONSTRAINT jobtrace_company_intel_pkey PRIMARY KEY (company_id);

ALTER TABLE ONLY jobs.jobtrace_company_suggestions
    ADD CONSTRAINT jobtrace_company_suggestions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_company_watches
    ADD CONSTRAINT jobtrace_company_watches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_company_watches
    ADD CONSTRAINT jobtrace_company_watches_profile_id_company_id_key UNIQUE (profile_id, company_id);

ALTER TABLE ONLY jobs.jobtrace_contact_touches
    ADD CONSTRAINT jobtrace_contact_touches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_contacts
    ADD CONSTRAINT jobtrace_contacts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_cover_letters
    ADD CONSTRAINT jobtrace_cover_letters_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_credit_ledger
    ADD CONSTRAINT jobtrace_credit_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_dedupe_exclusions
    ADD CONSTRAINT jobtrace_dedupe_exclusions_pair_uniq UNIQUE (job_id_a, job_id_b);

ALTER TABLE ONLY jobs.jobtrace_dedupe_exclusions
    ADD CONSTRAINT jobtrace_dedupe_exclusions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_device_notes
    ADD CONSTRAINT jobtrace_device_notes_pkey PRIMARY KEY (profile_id, kind, subject);

ALTER TABLE ONLY jobs.jobtrace_discovery_observations
    ADD CONSTRAINT jobtrace_discovery_observations_pkey PRIMARY KEY (discovery_id, source);

ALTER TABLE ONLY jobs.jobtrace_email_apply_operations
    ADD CONSTRAINT jobtrace_email_apply_operations_application_id_key UNIQUE (application_id);

ALTER TABLE ONLY jobs.jobtrace_email_apply_operations
    ADD CONSTRAINT jobtrace_email_apply_operations_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY jobs.jobtrace_email_apply_operations
    ADD CONSTRAINT jobtrace_email_apply_operations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_email_apply_resolution_audit
    ADD CONSTRAINT jobtrace_email_apply_resolution_audit_operation_id_key UNIQUE (operation_id);

ALTER TABLE ONLY jobs.jobtrace_email_apply_resolution_audit
    ADD CONSTRAINT jobtrace_email_apply_resolution_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_email_forward_outbox
    ADD CONSTRAINT jobtrace_email_forward_outbox_pkey PRIMARY KEY (message_id);

ALTER TABLE ONLY jobs.jobtrace_email_messages
    ADD CONSTRAINT jobtrace_email_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_email_threads
    ADD CONSTRAINT jobtrace_email_threads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_events
    ADD CONSTRAINT jobtrace_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_extension_pairing_codes
    ADD CONSTRAINT jobtrace_extension_pairing_codes_pkey PRIMARY KEY (code_hash);

ALTER TABLE ONLY jobs.jobtrace_extension_tokens
    ADD CONSTRAINT jobtrace_extension_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_extension_tokens
    ADD CONSTRAINT jobtrace_extension_tokens_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY jobs.jobtrace_fit_resume_activity
    ADD CONSTRAINT jobtrace_fit_resume_activity_pkey PRIMARY KEY (resume_id);

ALTER TABLE ONLY jobs.jobtrace_forwarded_applications
    ADD CONSTRAINT jobtrace_forwarded_applications_pkey PRIMARY KEY (profile_id, fingerprint);

ALTER TABLE ONLY jobs.jobtrace_imports
    ADD CONSTRAINT jobtrace_imports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_ingest_settings
    ADD CONSTRAINT jobtrace_ingest_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_interview_event_reminders
    ADD CONSTRAINT jobtrace_interview_event_reminders_pkey PRIMARY KEY (event_id, reminder_key);

ALTER TABLE ONLY jobs.jobtrace_interview_events
    ADD CONSTRAINT jobtrace_interview_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_interview_events
    ADD CONSTRAINT jobtrace_interview_events_source_message_id_key UNIQUE (source_message_id);

ALTER TABLE ONLY jobs.jobtrace_interview_prep_notes
    ADD CONSTRAINT jobtrace_interview_prep_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_job_reports
    ADD CONSTRAINT jobtrace_job_reports_job_profile_key UNIQUE (job_id, profile_id);

ALTER TABLE ONLY jobs.jobtrace_job_reports
    ADD CONSTRAINT jobtrace_job_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_job_sources
    ADD CONSTRAINT jobtrace_job_sources_canonical_job_id_source_job_id_key UNIQUE (canonical_job_id, source_job_id);

ALTER TABLE ONLY jobs.jobtrace_job_sources
    ADD CONSTRAINT jobtrace_job_sources_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_jobs
    ADD CONSTRAINT jobtrace_jobs_company_id_external_id_key UNIQUE (company_id, external_id);

ALTER TABLE ONLY jobs.jobtrace_jobs
    ADD CONSTRAINT jobtrace_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_mail_forward_settings
    ADD CONSTRAINT jobtrace_mail_forward_settings_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_match_scores
    ADD CONSTRAINT jobtrace_match_scores_pkey PRIMARY KEY (resume_id, job_id);

ALTER TABLE ONLY jobs.jobtrace_mock_interview_turns
    ADD CONSTRAINT jobtrace_mock_interview_turns_pkey PRIMARY KEY (interview_id, "position");

ALTER TABLE ONLY jobs.jobtrace_mock_interviews
    ADD CONSTRAINT jobtrace_mock_interviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_mutes
    ADD CONSTRAINT jobtrace_mutes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_notifications
    ADD CONSTRAINT jobtrace_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_oauth_clients
    ADD CONSTRAINT jobtrace_oauth_clients_pkey PRIMARY KEY (client_id);

ALTER TABLE ONLY jobs.jobtrace_oauth_codes
    ADD CONSTRAINT jobtrace_oauth_codes_pkey PRIMARY KEY (code_hash);

ALTER TABLE ONLY jobs.jobtrace_oauth_tokens
    ADD CONSTRAINT jobtrace_oauth_tokens_access_hash_key UNIQUE (access_hash);

ALTER TABLE ONLY jobs.jobtrace_oauth_tokens
    ADD CONSTRAINT jobtrace_oauth_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_oauth_tokens
    ADD CONSTRAINT jobtrace_oauth_tokens_refresh_hash_key UNIQUE (refresh_hash);

ALTER TABLE ONLY jobs.jobtrace_observations
    ADD CONSTRAINT jobtrace_observations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_offers
    ADD CONSTRAINT jobtrace_offers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_pipeline_policy
    ADD CONSTRAINT jobtrace_pipeline_policy_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_rejection_hits
    ADD CONSTRAINT jobtrace_rejection_hits_pkey PRIMARY KEY (profile_id, job_id, kind, norm);

ALTER TABLE ONLY jobs.jobtrace_rejection_patterns
    ADD CONSTRAINT jobtrace_rejection_patterns_pkey PRIMARY KEY (profile_id, kind, norm);

ALTER TABLE ONLY jobs.jobtrace_review_decisions
    ADD CONSTRAINT jobtrace_review_decisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_review_decisions
    ADD CONSTRAINT jobtrace_review_decisions_profile_id_job_id_key UNIQUE (profile_id, job_id);

ALTER TABLE ONLY jobs.jobtrace_salary_history
    ADD CONSTRAINT jobtrace_salary_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_saved_search_hits
    ADD CONSTRAINT jobtrace_saved_search_hits_pkey PRIMARY KEY (search_id, job_id);

ALTER TABLE ONLY jobs.jobtrace_saved_searches
    ADD CONSTRAINT jobtrace_saved_searches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_saved_searches
    ADD CONSTRAINT jobtrace_saved_searches_profile_id_name_key UNIQUE (profile_id, name);

ALTER TABLE ONLY jobs.jobtrace_search_roles
    ADD CONSTRAINT jobtrace_search_roles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_site_accounts
    ADD CONSTRAINT jobtrace_site_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_site_accounts
    ADD CONSTRAINT jobtrace_site_accounts_profile_id_site_key_key UNIQUE (profile_id, site_key);

ALTER TABLE ONLY jobs.jobtrace_source_config
    ADD CONSTRAINT jobtrace_source_config_pkey PRIMARY KEY (source);

ALTER TABLE ONLY jobs.jobtrace_source_health_log
    ADD CONSTRAINT jobtrace_source_health_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_telegram_links
    ADD CONSTRAINT jobtrace_telegram_links_chat_id_key UNIQUE (chat_id);

ALTER TABLE ONLY jobs.jobtrace_telegram_links
    ADD CONSTRAINT jobtrace_telegram_links_link_code_hash_key UNIQUE (link_code_hash);

ALTER TABLE ONLY jobs.jobtrace_telegram_links
    ADD CONSTRAINT jobtrace_telegram_links_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.jobtrace_usage_events
    ADD CONSTRAINT jobtrace_usage_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.jobtrace_work_search_activities
    ADD CONSTRAINT jobtrace_work_search_activities_client_key UNIQUE (profile_id, client_id);

ALTER TABLE ONLY jobs.jobtrace_work_search_activities
    ADD CONSTRAINT jobtrace_work_search_activities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.notification_email_outbox
    ADD CONSTRAINT notification_email_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.private_follow_ups
    ADD CONSTRAINT private_follow_ups_pkey PRIMARY KEY (profile_id);

ALTER TABLE ONLY jobs.resend_webhook_events
    ADD CONSTRAINT resend_webhook_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY jobs.resume_ai_cache
    ADD CONSTRAINT resume_ai_cache_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.resume_ai_cache
    ADD CONSTRAINT resume_ai_cache_resume_id_cache_key_key UNIQUE (resume_id, cache_key);

ALTER TABLE ONLY jobs.resume_chunks
    ADD CONSTRAINT resume_chunks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.resume_chunks
    ADD CONSTRAINT resume_chunks_resume_id_ordinal_key UNIQUE (resume_id, ordinal);

ALTER TABLE ONLY jobs.resume_hosted_draft_leases
    ADD CONSTRAINT resume_hosted_draft_leases_pkey PRIMARY KEY (resume_id, cache_key);

ALTER TABLE ONLY jobs.resume_snapshots
    ADD CONSTRAINT resume_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.resume_upload_usage
    ADD CONSTRAINT resume_upload_usage_pkey PRIMARY KEY (owner_profile_id);

ALTER TABLE ONLY jobs.resume_variants
    ADD CONSTRAINT resume_variants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY jobs.resumes
    ADD CONSTRAINT resumes_pkey PRIMARY KEY (id);



-- === INDEXES ===

CREATE UNIQUE INDEX companies_domain_key ON jobs.companies USING btree (domain) WHERE (domain IS NOT NULL);

CREATE INDEX companies_enrichment_idx ON jobs.companies USING btree (enrichment_status, last_enriched_at NULLS FIRST);

CREATE INDEX companies_fts_idx ON jobs.companies USING gin (to_tsvector('english'::regconfig, ((((name || ' '::text) || COALESCE(industry, ''::text)) || ' '::text) || COALESCE(short_description, ''::text))));

CREATE INDEX companies_hq_idx ON jobs.companies USING btree (hq_country, hq_region, hq_city);

CREATE INDEX companies_industry_idx ON jobs.companies USING btree (lower(industry)) WHERE (industry <> ''::text);

CREATE INDEX companies_name_trgm_idx ON jobs.companies USING gin (name public.gin_trgm_ops);

CREATE INDEX companies_normalized_name_idx ON jobs.companies USING btree (normalized_name);

CREATE INDEX companies_parent_idx ON jobs.companies USING btree (parent_company_id) WHERE (parent_company_id IS NOT NULL);

CREATE INDEX company_enrichment_queue_claim_idx ON jobs.company_enrichment_queue USING btree (priority, next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));

CREATE INDEX company_enrichment_queue_lease_idx ON jobs.company_enrichment_queue USING btree (lease_expires_at) WHERE (status = 'running'::text);

CREATE INDEX company_events_company_idx ON jobs.company_events USING btree (company_id, occurred_at DESC);

CREATE INDEX company_events_kind_idx ON jobs.company_events USING btree (kind, occurred_at DESC);

CREATE INDEX company_hiring_snapshots_date_idx ON jobs.company_hiring_snapshots USING btree (snapshot_date DESC);

CREATE INDEX company_identifiers_company_idx ON jobs.company_identifiers USING btree (company_id, kind);

CREATE INDEX company_openings_title_trgm_idx ON jobs.company_openings USING gin (lower(title) public.gin_trgm_ops);

CREATE INDEX company_revisions_company_idx ON jobs.company_revisions USING btree (company_id, revision DESC);

CREATE INDEX company_revisions_created_idx ON jobs.company_revisions USING btree (created_at DESC);

CREATE INDEX employer_applicant_assignments_assigned_by_profile_id_idx ON jobs.employer_applicant_assignments USING btree (assigned_by_profile_id);

CREATE INDEX employer_applicant_assignments_assignee_profile_id_idx ON jobs.employer_applicant_assignments USING btree (assignee_profile_id);

CREATE INDEX employer_applicant_assignments_organization_id_idx ON jobs.employer_applicant_assignments USING btree (organization_id);

CREATE INDEX employer_applicant_assignments_submission_org_idx ON jobs.employer_applicant_assignments USING btree (submission_id, organization_id);

CREATE INDEX employer_applicant_events_actor_profile_id_idx ON jobs.employer_applicant_events USING btree (actor_profile_id) WHERE (actor_profile_id IS NOT NULL);

CREATE INDEX employer_applicant_events_organization_id_idx ON jobs.employer_applicant_events USING btree (organization_id);

CREATE INDEX employer_applicant_events_submission_idx ON jobs.employer_applicant_events USING btree (submission_id, created_at DESC);

CREATE INDEX employer_applicant_events_submission_org_idx ON jobs.employer_applicant_events USING btree (submission_id, organization_id);

CREATE INDEX employer_applicant_notes_author_profile_id_idx ON jobs.employer_applicant_notes USING btree (author_profile_id);

CREATE INDEX employer_applicant_notes_organization_id_idx ON jobs.employer_applicant_notes USING btree (organization_id);

CREATE INDEX employer_applicant_notes_submission_idx ON jobs.employer_applicant_notes USING btree (submission_id, created_at DESC);

CREATE INDEX employer_applicant_notes_submission_org_idx ON jobs.employer_applicant_notes USING btree (submission_id, organization_id);

CREATE UNIQUE INDEX employer_application_idempotency_uidx ON jobs.employer_application_submissions USING btree (candidate_profile_id, idempotency_key) WHERE (idempotency_key <> ''::text);

CREATE INDEX employer_application_org_stage_idx ON jobs.employer_application_submissions USING btree (organization_id, stage, submitted_at DESC);

CREATE INDEX employer_application_posting_idx ON jobs.employer_application_submissions USING btree (posting_id, submitted_at DESC);

CREATE INDEX employer_application_submissions_candidate_profile_id_idx ON jobs.employer_application_submissions USING btree (candidate_profile_id);

CREATE INDEX employer_application_submissions_catalog_job_id_idx ON jobs.employer_application_submissions USING btree (catalog_job_id) WHERE (catalog_job_id IS NOT NULL);

CREATE INDEX employer_application_submissions_posting_org_idx ON jobs.employer_application_submissions USING btree (posting_id, organization_id);

CREATE INDEX employer_application_submissions_private_application_id_idx ON jobs.employer_application_submissions USING btree (private_application_id) WHERE (private_application_id IS NOT NULL);

CREATE INDEX employer_application_submissions_resume_id_idx ON jobs.employer_application_submissions USING btree (resume_id) WHERE (resume_id IS NOT NULL);

CREATE INDEX employer_application_submissions_resume_variant_id_idx ON jobs.employer_application_submissions USING btree (resume_variant_id) WHERE (resume_variant_id IS NOT NULL);

CREATE INDEX employer_audit_records_actor_profile_id_idx ON jobs.employer_audit_records USING btree (actor_profile_id) WHERE (actor_profile_id IS NOT NULL);

CREATE INDEX employer_audit_records_org_idx ON jobs.employer_audit_records USING btree (organization_id, created_at DESC);

CREATE INDEX employer_company_claims_claimant_profile_id_idx ON jobs.employer_company_claims USING btree (claimant_profile_id);

CREATE INDEX employer_company_claims_org_idx ON jobs.employer_company_claims USING btree (organization_id, created_at DESC);

CREATE UNIQUE INDEX employer_company_claims_pending_uidx ON jobs.employer_company_claims USING btree (organization_id) WHERE (status = ANY (ARRAY['pending'::text, 'manual_pending'::text]));

CREATE INDEX employer_company_claims_reviewed_by_profile_id_idx ON jobs.employer_company_claims USING btree (reviewed_by_profile_id) WHERE (reviewed_by_profile_id IS NOT NULL);

CREATE INDEX employer_interviews_created_by_profile_id_idx ON jobs.employer_interviews USING btree (created_by_profile_id);

CREATE INDEX employer_interviews_org_upcoming_idx ON jobs.employer_interviews USING btree (organization_id, starts_at) WHERE (status = 'scheduled'::text);

CREATE INDEX employer_interviews_organization_id_idx ON jobs.employer_interviews USING btree (organization_id);

CREATE INDEX employer_interviews_submission_idx ON jobs.employer_interviews USING btree (submission_id, starts_at);

CREATE INDEX employer_interviews_submission_org_idx ON jobs.employer_interviews USING btree (submission_id, organization_id);

CREATE INDEX employer_job_posting_versions_changed_by_profile_id_idx ON jobs.employer_job_posting_versions USING btree (changed_by_profile_id) WHERE (changed_by_profile_id IS NOT NULL);

CREATE INDEX employer_job_postings_created_by_profile_id_idx ON jobs.employer_job_postings USING btree (created_by_profile_id);

CREATE UNIQUE INDEX employer_job_postings_id_org_uidx ON jobs.employer_job_postings USING btree (id, organization_id);

CREATE UNIQUE INDEX employer_job_postings_idempotency_uidx ON jobs.employer_job_postings USING btree (organization_id, idempotency_key) WHERE (idempotency_key <> ''::text);

CREATE INDEX employer_job_postings_org_idx ON jobs.employer_job_postings USING btree (organization_id, status, updated_at DESC);

CREATE UNIQUE INDEX employer_memberships_email_uidx ON jobs.employer_memberships USING btree (organization_id, lower(invite_email)) WHERE ((invite_email IS NOT NULL) AND (status <> 'revoked'::text));

CREATE INDEX employer_memberships_invited_by_profile_id_idx ON jobs.employer_memberships USING btree (invited_by_profile_id) WHERE (invited_by_profile_id IS NOT NULL);

CREATE INDEX employer_memberships_organization_id_idx ON jobs.employer_memberships USING btree (organization_id);

CREATE INDEX employer_memberships_profile_idx ON jobs.employer_memberships USING btree (profile_id, status, updated_at DESC);

CREATE UNIQUE INDEX employer_memberships_profile_uidx ON jobs.employer_memberships USING btree (organization_id, profile_id) WHERE ((profile_id IS NOT NULL) AND (status <> 'revoked'::text));

CREATE INDEX employer_message_threads_org_idx ON jobs.employer_message_threads USING btree (organization_id, last_message_at DESC);

CREATE INDEX employer_message_threads_submission_org_idx ON jobs.employer_message_threads USING btree (submission_id, organization_id);

CREATE UNIQUE INDEX employer_messages_idempotency_uidx ON jobs.employer_messages USING btree (thread_id, direction, idempotency_key) WHERE (idempotency_key <> ''::text);

CREATE INDEX employer_messages_organization_id_idx ON jobs.employer_messages USING btree (organization_id);

CREATE INDEX employer_messages_sender_profile_id_idx ON jobs.employer_messages USING btree (sender_profile_id) WHERE (sender_profile_id IS NOT NULL);

CREATE INDEX employer_messages_thread_idx ON jobs.employer_messages USING btree (thread_id, created_at);

CREATE INDEX employer_messages_thread_org_idx ON jobs.employer_messages USING btree (thread_id, organization_id);

CREATE INDEX employer_notifications_organization_id_idx ON jobs.employer_notifications USING btree (organization_id);

CREATE INDEX employer_notifications_posting_id_idx ON jobs.employer_notifications USING btree (posting_id) WHERE (posting_id IS NOT NULL);

CREATE INDEX employer_notifications_profile_idx ON jobs.employer_notifications USING btree (profile_id, organization_id, id DESC);

CREATE INDEX employer_notifications_submission_id_idx ON jobs.employer_notifications USING btree (submission_id) WHERE (submission_id IS NOT NULL);

CREATE INDEX employer_organizations_creator_idx ON jobs.employer_organizations USING btree (created_by_profile_id, created_at DESC);

CREATE UNIQUE INDEX employer_submissions_id_org_uidx ON jobs.employer_application_submissions USING btree (id, organization_id);

CREATE UNIQUE INDEX employer_threads_id_org_uidx ON jobs.employer_message_threads USING btree (id, organization_id);

CREATE INDEX idx_employer_erp_links_linked_by ON jobs.employer_erp_links USING btree (linked_by_profile_id) WHERE (linked_by_profile_id IS NOT NULL);

CREATE INDEX idx_employer_erp_links_tenant ON jobs.employer_erp_links USING btree (erp_tenant_id);

CREATE INDEX idx_jobtrace_applications_erp_link ON jobs.jobtrace_applications USING btree (erp_job_application_id) WHERE (erp_job_application_id IS NOT NULL);

CREATE INDEX idx_jobtrace_email_messages_profile_received_id ON jobs.jobtrace_email_messages USING btree (profile_id, received_at DESC, id DESC);

CREATE INDEX idx_jobtrace_notifications_profile_id ON jobs.jobtrace_notifications USING btree (profile_id, id);

CREATE INDEX idx_resend_webhook_events_processed_id ON jobs.resend_webhook_events USING btree (processed_at DESC, event_id DESC);

CREATE INDEX interview_prep_items_plan_idx ON jobs.interview_prep_items USING btree (plan_id, sort_order);

CREATE INDEX interview_prep_plans_profile_idx ON jobs.interview_prep_plans USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_ai_apply_run_answers_profile_idx ON jobs.jobtrace_ai_apply_run_answers USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_ai_apply_runs_application_updated ON jobs.jobtrace_ai_apply_runs USING btree (application_id, updated_at DESC, id DESC);

CREATE INDEX jobtrace_ai_apply_runs_email_due ON jobs.jobtrace_ai_apply_runs USING btree (COALESCE(hold_until, queued_at)) WHERE ((channel = 'email'::text) AND (status = ANY (ARRAY['queued'::text, 'running'::text])));

CREATE INDEX jobtrace_ai_apply_runs_job_id_idx ON jobs.jobtrace_ai_apply_runs USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_ai_apply_runs_needs_user_idx ON jobs.jobtrace_ai_apply_runs USING btree (profile_id) WHERE (status = 'needs_user'::text);

CREATE UNIQUE INDEX jobtrace_ai_apply_runs_one_open ON jobs.jobtrace_ai_apply_runs USING btree (application_id) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text, 'needs_user'::text]));

CREATE INDEX jobtrace_ai_apply_runs_profile_active ON jobs.jobtrace_ai_apply_runs USING btree (profile_id, (
CASE status
    WHEN 'needs_user'::text THEN 0
    WHEN 'running'::text THEN 1
    ELSE 2
END), queued_at DESC, id DESC) WHERE (status = ANY (ARRAY['needs_user'::text, 'running'::text, 'queued'::text]));

CREATE INDEX jobtrace_ai_apply_runs_profile_history ON jobs.jobtrace_ai_apply_runs USING btree (profile_id, COALESCE(finished_at, queued_at) DESC, id DESC) WHERE (status = ANY (ARRAY['submitted'::text, 'failed'::text, 'canceled'::text]));

CREATE INDEX jobtrace_ai_apply_runs_profile_recent ON jobs.jobtrace_ai_apply_runs USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_ai_apply_runs_profile_status ON jobs.jobtrace_ai_apply_runs USING btree (profile_id, status, queued_at);

CREATE INDEX jobtrace_ai_apply_runs_profile_updated ON jobs.jobtrace_ai_apply_runs USING btree (profile_id, updated_at DESC, id DESC);

CREATE INDEX jobtrace_ai_apply_runs_provider_running ON jobs.jobtrace_ai_apply_runs USING btree (ats_provider) WHERE (status = 'running'::text);

CREATE INDEX jobtrace_ai_apply_runs_providers ON jobs.jobtrace_ai_apply_runs USING gin (ai_providers);

CREATE INDEX jobtrace_ai_apply_runs_search_trgm ON jobs.jobtrace_ai_apply_runs USING gin (lower(((((COALESCE(site_key, ''::text) || ' '::text) || COALESCE(ats_provider, ''::text)) || ' '::text) || COALESCE(reason, ''::text))) public.gin_trgm_ops);

CREATE INDEX jobtrace_ai_apply_runs_site_running ON jobs.jobtrace_ai_apply_runs USING btree (site_key) WHERE (status = 'running'::text);

CREATE INDEX jobtrace_ai_apply_screenshot_objects_profile_id_idx ON jobs.jobtrace_ai_apply_screenshot_objects USING btree (profile_id, created_at);

CREATE INDEX jobtrace_ai_apply_starts_created_idx ON jobs.jobtrace_ai_apply_starts USING btree (created_at);

CREATE INDEX jobtrace_ai_apply_starts_profile_idx ON jobs.jobtrace_ai_apply_starts USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_ai_apply_starts_profile_site_idx ON jobs.jobtrace_ai_apply_starts USING btree (profile_id, site_key, created_at DESC);

CREATE INDEX jobtrace_answer_requests_last_run_id_idx ON jobs.jobtrace_answer_requests USING btree (last_run_id) WHERE (last_run_id IS NOT NULL);

CREATE INDEX jobtrace_answer_requests_open_idx ON jobs.jobtrace_answer_requests USING btree (profile_id, last_seen_at DESC) WHERE (dismissed_at IS NULL);

CREATE INDEX jobtrace_answers_profile_idx ON jobs.jobtrace_answers USING btree (profile_id, category);

CREATE INDEX jobtrace_applicant_profile_inbox_addr_norm_idx ON jobs.jobtrace_applicant_profile USING btree (lower(TRIM(BOTH FROM apply_inbox_address))) WHERE (apply_inbox_address IS NOT NULL);

CREATE UNIQUE INDEX jobtrace_applicant_profile_inbox_addr_uidx ON jobs.jobtrace_applicant_profile USING btree (apply_inbox_address) WHERE ((apply_inbox_address IS NOT NULL) AND (apply_inbox_address <> ''::text));

CREATE UNIQUE INDEX jobtrace_applicant_profile_inbox_local_uidx ON jobs.jobtrace_applicant_profile USING btree (apply_inbox_local_part) WHERE ((apply_inbox_local_part IS NOT NULL) AND (apply_inbox_local_part <> ''::text));

CREATE INDEX jobtrace_application_contacts_contact_id_idx ON jobs.jobtrace_application_contacts USING btree (contact_id);

CREATE INDEX jobtrace_application_discovery_company ON jobs.jobtrace_application_discovery USING btree (discovery_id);

CREATE INDEX jobtrace_application_discovery_matched_job_idx ON jobs.jobtrace_application_discovery USING btree (matched_job_id) WHERE (matched_job_id IS NOT NULL);

CREATE INDEX jobtrace_application_events_app_idx ON jobs.jobtrace_application_events USING btree (application_id, created_at DESC);

CREATE INDEX jobtrace_application_events_due_idx ON jobs.jobtrace_application_events USING btree (profile_id, due_at) WHERE ((kind = 'reminder'::text) AND (completed_at IS NULL) AND (due_at IS NOT NULL));

CREATE INDEX jobtrace_application_events_extension_token_id_idx ON jobs.jobtrace_application_events USING btree (extension_token_id) WHERE (extension_token_id IS NOT NULL);

CREATE INDEX jobtrace_application_events_profile_id_idx ON jobs.jobtrace_application_events USING btree (profile_id);

CREATE INDEX jobtrace_applications_ai_apply_search_trgm ON jobs.jobtrace_applications USING gin (lower(((COALESCE(job_title, ''::text) || ' '::text) || COALESCE(job_company, ''::text))) public.gin_trgm_ops);

CREATE INDEX jobtrace_applications_cover_letter_id_idx ON jobs.jobtrace_applications USING btree (cover_letter_id) WHERE (cover_letter_id IS NOT NULL);

CREATE INDEX jobtrace_applications_in_progress_remind_idx ON jobs.jobtrace_applications USING btree (profile_id, updated_at) WHERE ((status = 'in_progress'::text) AND (in_progress_reminder_count < 3));

CREATE INDEX jobtrace_applications_interview_session_id_idx ON jobs.jobtrace_applications USING btree (interview_session_id) WHERE (interview_session_id IS NOT NULL);

CREATE INDEX jobtrace_applications_job_id_idx ON jobs.jobtrace_applications USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_applications_kits_idx ON jobs.jobtrace_applications USING btree (profile_id, created_at DESC) WHERE ((capture_payload ->> 'source'::text) = 'kit'::text);

CREATE INDEX jobtrace_applications_last_extension_token_id_idx ON jobs.jobtrace_applications USING btree (last_extension_token_id) WHERE (last_extension_token_id IS NOT NULL);

CREATE INDEX jobtrace_applications_next_follow_up_idx ON jobs.jobtrace_applications USING btree (profile_id, next_follow_up_at) WHERE (next_follow_up_at IS NOT NULL);

CREATE UNIQUE INDEX jobtrace_applications_profile_canonical_url_uidx ON jobs.jobtrace_applications USING btree (profile_id, canonical_url) WHERE (canonical_url <> ''::text);

CREATE UNIQUE INDEX jobtrace_applications_profile_client_event_uidx ON jobs.jobtrace_applications USING btree (profile_id, last_client_event_id) WHERE (last_client_event_id <> ''::text);

CREATE UNIQUE INDEX jobtrace_applications_profile_external_job_v3_uidx ON jobs.jobtrace_applications USING btree (profile_id, ats_provider, ats_tenant, external_job_id) WHERE ((ats_provider <> ''::text) AND (ats_tenant <> ''::text) AND (external_job_id <> ''::text));

CREATE INDEX jobtrace_applications_profile_idx ON jobs.jobtrace_applications USING btree (profile_id, updated_at DESC);

CREATE INDEX jobtrace_applications_profile_stage_entered_idx ON jobs.jobtrace_applications USING btree (profile_id, status, stage_entered_at DESC);

CREATE INDEX jobtrace_applications_resume_id_idx ON jobs.jobtrace_applications USING btree (resume_id) WHERE (resume_id IS NOT NULL);

CREATE INDEX jobtrace_applications_resume_variant_id_idx ON jobs.jobtrace_applications USING btree (resume_variant_id) WHERE (resume_variant_id IS NOT NULL);

CREATE INDEX jobtrace_applications_role_id_idx ON jobs.jobtrace_applications USING btree (role_id) WHERE (role_id IS NOT NULL);

CREATE INDEX jobtrace_applications_role_idx ON jobs.jobtrace_applications USING btree (profile_id, role_id) WHERE (role_id IS NOT NULL);

CREATE INDEX jobtrace_applications_silence_idx ON jobs.jobtrace_applications USING btree (pipeline_activity_at) WHERE (status = 'applied'::text);

CREATE INDEX jobtrace_applications_snoozed_until_idx ON jobs.jobtrace_applications USING btree (profile_id, snoozed_until) WHERE (snoozed_until IS NOT NULL);

CREATE INDEX jobtrace_apply_inbox_aliases_profile_idx ON jobs.jobtrace_apply_inbox_aliases USING btree (profile_id);

CREATE INDEX jobtrace_bookmarks_job_id_idx ON jobs.jobtrace_bookmarks USING btree (job_id);

CREATE INDEX jobtrace_bookmarks_profile_idx ON jobs.jobtrace_bookmarks USING btree (profile_id, collection, updated_at DESC);

CREATE INDEX jobtrace_companies_canonical_idx ON jobs.jobtrace_companies USING btree (canonical_company_id) WHERE (canonical_company_id IS NOT NULL);

CREATE INDEX jobtrace_companies_domain_trgm_idx ON jobs.jobtrace_companies USING gin (lower(domain) public.gin_trgm_ops);

CREATE INDEX jobtrace_companies_logo_todo_idx ON jobs.jobtrace_companies USING btree (logo_next_attempt_at) WHERE ((logo_url = ''::text) OR (logo_source = ANY (ARRAY['guess'::text, 'fallback'::text])));

CREATE INDEX jobtrace_companies_name_trgm_idx ON jobs.jobtrace_companies USING gin (lower(name) public.gin_trgm_ops);

CREATE INDEX jobtrace_companies_poll_idx ON jobs.jobtrace_companies USING btree (poll_enabled, last_polled_at NULLS FIRST);

CREATE INDEX jobtrace_companies_provider_token_idx ON jobs.jobtrace_companies USING btree (ats_provider, lower(board_token));

CREATE INDEX jobtrace_company_discovery_board_idx ON jobs.jobtrace_company_discovery USING btree (board_id) WHERE (board_id IS NOT NULL);

CREATE INDEX jobtrace_company_discovery_due ON jobs.jobtrace_company_discovery USING btree (next_attempt_at) WHERE (state <> 'paused'::text);

CREATE INDEX jobtrace_company_suggestions_profile_id_idx ON jobs.jobtrace_company_suggestions USING btree (profile_id);

CREATE INDEX jobtrace_company_suggestions_promoted_company_id_idx ON jobs.jobtrace_company_suggestions USING btree (promoted_company_id) WHERE (promoted_company_id IS NOT NULL);

CREATE INDEX jobtrace_company_suggestions_status_idx ON jobs.jobtrace_company_suggestions USING btree (status, created_at DESC);

CREATE INDEX jobtrace_company_watches_company_id_idx ON jobs.jobtrace_company_watches USING btree (company_id);

CREATE INDEX jobtrace_company_watches_company_idx ON jobs.jobtrace_company_watches USING btree (company_id) WHERE active;

CREATE INDEX jobtrace_contact_touches_application_id_idx ON jobs.jobtrace_contact_touches USING btree (application_id) WHERE (application_id IS NOT NULL);

CREATE INDEX jobtrace_contact_touches_contact_id_idx ON jobs.jobtrace_contact_touches USING btree (contact_id);

CREATE INDEX jobtrace_contact_touches_followup_idx ON jobs.jobtrace_contact_touches USING btree (profile_id, follow_up_at) WHERE (follow_up_at IS NOT NULL);

CREATE INDEX jobtrace_contact_touches_profile_id_idx ON jobs.jobtrace_contact_touches USING btree (profile_id);

CREATE INDEX jobtrace_contacts_company_id_idx ON jobs.jobtrace_contacts USING btree (company_id) WHERE (company_id IS NOT NULL);

CREATE INDEX jobtrace_contacts_next_follow_up_idx ON jobs.jobtrace_contacts USING btree (profile_id, next_follow_up_at) WHERE (next_follow_up_at IS NOT NULL);

CREATE INDEX jobtrace_contacts_profile_idx ON jobs.jobtrace_contacts USING btree (profile_id, company_id);

CREATE INDEX jobtrace_cover_letters_job_idx ON jobs.jobtrace_cover_letters USING btree (job_id);

CREATE INDEX jobtrace_cover_letters_profile_idx ON jobs.jobtrace_cover_letters USING btree (profile_id, created_at DESC);

CREATE UNIQUE INDEX jobtrace_credit_ledger_ai_apply_ref_uidx ON jobs.jobtrace_credit_ledger USING btree (profile_id, ref_id) WHERE (reason = 'ai_apply'::text);

CREATE INDEX jobtrace_credit_ledger_profile_idx ON jobs.jobtrace_credit_ledger USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_dedupe_exclusions_b_idx ON jobs.jobtrace_dedupe_exclusions USING btree (job_id_b);

CREATE INDEX jobtrace_email_apply_operations_due_idx ON jobs.jobtrace_email_apply_operations USING btree (next_attempt_at, created_at) WHERE (completed_at IS NULL);

CREATE INDEX jobtrace_email_apply_operations_job_id_idx ON jobs.jobtrace_email_apply_operations USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_email_apply_operations_profile_id_idx ON jobs.jobtrace_email_apply_operations USING btree (profile_id);

CREATE INDEX jobtrace_email_apply_resolution_audit_actor_profile_id_idx ON jobs.jobtrace_email_apply_resolution_audit USING btree (actor_profile_id) WHERE (actor_profile_id IS NOT NULL);

CREATE INDEX jobtrace_email_apply_resolution_profile_idx ON jobs.jobtrace_email_apply_resolution_audit USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_email_apply_reviews_profile_page_idx ON jobs.jobtrace_email_apply_operations USING btree (profile_id, created_at DESC, id DESC) WHERE (state = 'needs_review'::text);

CREATE INDEX jobtrace_email_forward_outbox_pending_idx ON jobs.jobtrace_email_forward_outbox USING btree (next_attempt_at, message_id) WHERE (delivered_at IS NULL);

CREATE INDEX jobtrace_email_forward_outbox_profile_id_idx ON jobs.jobtrace_email_forward_outbox USING btree (profile_id);

CREATE INDEX jobtrace_email_messages_label_idx ON jobs.jobtrace_email_messages USING btree (profile_id, label) WHERE (label <> ''::text);

CREATE UNIQUE INDEX jobtrace_email_messages_provider_uidx ON jobs.jobtrace_email_messages USING btree (provider_id) WHERE (provider_id <> ''::text);

CREATE INDEX jobtrace_email_messages_thread_idx ON jobs.jobtrace_email_messages USING btree (thread_id, received_at);

CREATE INDEX jobtrace_email_messages_unread_idx ON jobs.jobtrace_email_messages USING btree (profile_id, read_at) WHERE (read_at IS NULL);

CREATE INDEX jobtrace_email_threads_application_id_idx ON jobs.jobtrace_email_threads USING btree (application_id) WHERE (application_id IS NOT NULL);

CREATE INDEX jobtrace_email_threads_job_id_idx ON jobs.jobtrace_email_threads USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_email_threads_profile_idx ON jobs.jobtrace_email_threads USING btree (profile_id, last_message_at DESC);

CREATE INDEX jobtrace_email_threads_snoozed_idx ON jobs.jobtrace_email_threads USING btree (profile_id, snoozed_until) WHERE ((snoozed_until IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX jobtrace_email_threads_starred_idx ON jobs.jobtrace_email_threads USING btree (profile_id, last_message_at DESC) WHERE ((starred_at IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX jobtrace_email_threads_user_label_idx ON jobs.jobtrace_email_threads USING btree (profile_id, user_label) WHERE ((user_label IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX jobtrace_email_threads_visible_idx ON jobs.jobtrace_email_threads USING btree (profile_id, last_message_at DESC) WHERE (deleted_at IS NULL);

CREATE INDEX jobtrace_events_job_idx ON jobs.jobtrace_events USING btree (job_id, occurred_at DESC);

CREATE INDEX jobtrace_events_job_kind_idx ON jobs.jobtrace_events USING btree (job_id, kind);

CREATE INDEX jobtrace_events_kind_idx ON jobs.jobtrace_events USING btree (kind, occurred_at DESC);

CREATE INDEX jobtrace_extension_pairing_codes_expires_at_idx ON jobs.jobtrace_extension_pairing_codes USING btree (expires_at);

CREATE INDEX jobtrace_extension_pairing_codes_profile_id_idx ON jobs.jobtrace_extension_pairing_codes USING btree (profile_id);

CREATE INDEX jobtrace_extension_tokens_active_idx ON jobs.jobtrace_extension_tokens USING btree (token_hash) WHERE (revoked_at IS NULL);

CREATE INDEX jobtrace_extension_tokens_profile_idx ON jobs.jobtrace_extension_tokens USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_extension_tokens_profile_live_idx ON jobs.jobtrace_extension_tokens USING btree (profile_id, last_used_at) WHERE ((revoked_at IS NULL) AND (rotated_at IS NULL));

CREATE INDEX jobtrace_extension_tokens_replaced_by_idx ON jobs.jobtrace_extension_tokens USING btree (replaced_by) WHERE (replaced_by IS NOT NULL);

CREATE INDEX jobtrace_fit_resume_activity_profile_idx ON jobs.jobtrace_fit_resume_activity USING btree (profile_id);

CREATE INDEX jobtrace_fit_resume_activity_used_idx ON jobs.jobtrace_fit_resume_activity USING btree (last_used_at DESC);

CREATE INDEX jobtrace_forwarded_applications_application_idx ON jobs.jobtrace_forwarded_applications USING btree (application_id);

CREATE INDEX jobtrace_imports_job_id_idx ON jobs.jobtrace_imports USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_imports_owner_idx ON jobs.jobtrace_imports USING btree (owner_profile_id, created_at DESC);

CREATE INDEX jobtrace_imports_status_idx ON jobs.jobtrace_imports USING btree (status);

CREATE INDEX jobtrace_ingest_settings_updated_by_idx ON jobs.jobtrace_ingest_settings USING btree (updated_by) WHERE (updated_by IS NOT NULL);

CREATE INDEX jobtrace_interview_events_action_reminders_idx ON jobs.jobtrace_interview_events USING btree (created_at, id) WHERE (status = 'action_required'::text);

CREATE INDEX jobtrace_interview_events_application_idx ON jobs.jobtrace_interview_events USING btree (application_id) WHERE (application_id IS NOT NULL);

CREATE INDEX jobtrace_interview_events_job_id_idx ON jobs.jobtrace_interview_events USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_interview_events_profile_idx ON jobs.jobtrace_interview_events USING btree (profile_id, status, starts_at NULLS FIRST, created_at DESC);

CREATE INDEX jobtrace_interview_events_scheduled_reminders_idx ON jobs.jobtrace_interview_events USING btree (starts_at, id) WHERE (status = 'scheduled'::text);

CREATE INDEX jobtrace_interview_events_thread_id_idx ON jobs.jobtrace_interview_events USING btree (thread_id);

CREATE INDEX jobtrace_interview_prep_notes_app_idx ON jobs.jobtrace_interview_prep_notes USING btree (profile_id, application_id, created_at DESC);

CREATE INDEX jobtrace_interview_prep_notes_application_id_idx ON jobs.jobtrace_interview_prep_notes USING btree (application_id);

CREATE INDEX jobtrace_job_reports_profile_idx ON jobs.jobtrace_job_reports USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_job_sources_canonical_idx ON jobs.jobtrace_job_sources USING btree (canonical_job_id, last_seen_at DESC);

CREATE INDEX jobtrace_job_sources_source_job_idx ON jobs.jobtrace_job_sources USING btree (source_job_id);

CREATE INDEX jobtrace_jobs_apply_email_idx ON jobs.jobtrace_jobs USING btree (apply_email) WHERE (apply_email <> ''::text);

CREATE INDEX jobtrace_jobs_benefits_idx ON jobs.jobtrace_jobs USING gin (benefits);

CREATE INDEX jobtrace_jobs_canonical_apply_idx ON jobs.jobtrace_jobs USING btree (canonical_apply_url) WHERE (canonical_apply_url <> ''::text);

CREATE INDEX jobtrace_jobs_canonical_id_idx ON jobs.jobtrace_jobs USING btree (canonical_job_id) WHERE (canonical_job_id IS NOT NULL);

CREATE INDEX jobtrace_jobs_company_canonical_active_idx ON jobs.jobtrace_jobs USING btree (company_id, is_canonical, status) WHERE ((is_canonical = true) AND (status = 'active'::text));

CREATE INDEX jobtrace_jobs_company_idx ON jobs.jobtrace_jobs USING btree (company_id, status, last_seen_at DESC);

CREATE INDEX jobtrace_jobs_compensation_idx ON jobs.jobtrace_jobs USING btree (salary_currency, salary_min, salary_max) WHERE ((status = 'active'::text) AND (NOT hidden));

CREATE INDEX jobtrace_jobs_contract_type_idx ON jobs.jobtrace_jobs USING btree (contract_type) WHERE (contract_type <> ''::text);

CREATE INDEX jobtrace_jobs_country_status_idx ON jobs.jobtrace_jobs USING btree (status, country) WHERE (NOT hidden);

CREATE INDEX jobtrace_jobs_dedupe_fp_idx ON jobs.jobtrace_jobs USING btree (dedupe_fingerprint, status) WHERE (dedupe_fingerprint <> ''::text);

CREATE INDEX jobtrace_jobs_ghost_idx ON jobs.jobtrace_jobs USING btree (ghost_score DESC, status);

CREATE INDEX jobtrace_jobs_hidden_idx ON jobs.jobtrace_jobs USING btree (hidden) WHERE (hidden = true);

CREATE INDEX jobtrace_jobs_is_canonical_idx ON jobs.jobtrace_jobs USING btree (is_canonical, status, first_seen_at DESC) WHERE (NOT hidden);

CREATE INDEX jobtrace_jobs_lat_lng_idx ON jobs.jobtrace_jobs USING btree (latitude, longitude) WHERE ((latitude IS NOT NULL) AND (longitude IS NOT NULL) AND (status = 'active'::text) AND (NOT hidden));

CREATE INDEX jobtrace_jobs_location_idx ON jobs.jobtrace_jobs USING btree (lower(location), status);

CREATE INDEX jobtrace_jobs_match_candidates_idx ON jobs.jobtrace_jobs USING btree (first_seen_at DESC, id DESC) WHERE ((status = 'active'::text) AND is_canonical AND (NOT hidden));

CREATE INDEX jobtrace_jobs_needs_geocode_idx ON jobs.jobtrace_jobs USING btree (last_seen_at DESC) WHERE ((status = 'active'::text) AND (NOT hidden) AND (geocode_status = ''::text) AND (location <> ''::text));

CREATE INDEX jobtrace_jobs_owner_profile_idx ON jobs.jobtrace_jobs USING btree (owner_profile_id) WHERE (owner_profile_id IS NOT NULL);

CREATE INDEX jobtrace_jobs_posted_idx ON jobs.jobtrace_jobs USING btree (posted_at DESC NULLS LAST);

CREATE INDEX jobtrace_jobs_product_filters_idx ON jobs.jobtrace_jobs USING btree (work_mode, employment_type, seniority, status) WHERE (NOT hidden);

CREATE INDEX jobtrace_jobs_role_category_idx ON jobs.jobtrace_jobs USING btree (role_category, status) WHERE (NOT hidden);

CREATE INDEX jobtrace_jobs_salary_insights_idx ON jobs.jobtrace_jobs USING btree (country, salary_currency, COALESCE(posted_at, first_seen_at)) WHERE ((status = 'active'::text) AND (NOT hidden));

CREATE INDEX jobtrace_jobs_skills_idx ON jobs.jobtrace_jobs USING gin (skills);

CREATE INDEX jobtrace_jobs_status_idx ON jobs.jobtrace_jobs USING btree (status, first_seen_at DESC);

CREATE INDEX jobtrace_jobs_title_trgm_idx ON jobs.jobtrace_jobs USING gin (lower(title) public.gin_trgm_ops);

CREATE INDEX jobtrace_match_scores_job_id_idx ON jobs.jobtrace_match_scores USING btree (job_id);

CREATE INDEX jobtrace_match_scores_resume_score_idx ON jobs.jobtrace_match_scores USING btree (resume_id, score DESC);

CREATE INDEX jobtrace_mock_interviews_application_id_idx ON jobs.jobtrace_mock_interviews USING btree (application_id) WHERE (application_id IS NOT NULL);

CREATE INDEX jobtrace_mock_interviews_job_id_idx ON jobs.jobtrace_mock_interviews USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_mock_interviews_profile_idx ON jobs.jobtrace_mock_interviews USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_mock_interviews_resume_id_idx ON jobs.jobtrace_mock_interviews USING btree (resume_id) WHERE (resume_id IS NOT NULL);

CREATE INDEX jobtrace_mutes_profile_idx ON jobs.jobtrace_mutes USING btree (profile_id, kind, created_at DESC);

CREATE UNIQUE INDEX jobtrace_mutes_target_uidx ON jobs.jobtrace_mutes USING btree (profile_id, kind, COALESCE((target_id)::text, lower(target_value)));

CREATE INDEX jobtrace_notifications_application_id_idx ON jobs.jobtrace_notifications USING btree (application_id) WHERE (application_id IS NOT NULL);

CREATE INDEX jobtrace_notifications_job_id_idx ON jobs.jobtrace_notifications USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX jobtrace_notifications_profile_idx ON jobs.jobtrace_notifications USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_notifications_unread_idx ON jobs.jobtrace_notifications USING btree (profile_id, read_at) WHERE (read_at IS NULL);

CREATE INDEX jobtrace_oauth_codes_client_id_idx ON jobs.jobtrace_oauth_codes USING btree (client_id);

CREATE INDEX jobtrace_oauth_codes_profile_id_idx ON jobs.jobtrace_oauth_codes USING btree (profile_id);

CREATE INDEX jobtrace_oauth_tokens_client_id_idx ON jobs.jobtrace_oauth_tokens USING btree (client_id);

CREATE INDEX jobtrace_oauth_tokens_profile_id_idx ON jobs.jobtrace_oauth_tokens USING btree (profile_id);

CREATE INDEX jobtrace_oauth_tokens_profile_idx ON jobs.jobtrace_oauth_tokens USING btree (profile_id, client_id) WHERE (revoked_at IS NULL);

CREATE INDEX jobtrace_observations_job_idx ON jobs.jobtrace_observations USING btree (job_id, seen_at DESC);

CREATE INDEX jobtrace_observations_seen_at_brin ON jobs.jobtrace_observations USING brin (seen_at);

CREATE INDEX jobtrace_offers_application_id_idx ON jobs.jobtrace_offers USING btree (application_id) WHERE (application_id IS NOT NULL);

CREATE INDEX jobtrace_offers_profile_idx ON jobs.jobtrace_offers USING btree (profile_id, updated_at DESC);

CREATE INDEX jobtrace_rejection_hits_job_id_idx ON jobs.jobtrace_rejection_hits USING btree (job_id);

CREATE INDEX jobtrace_rejection_hits_pattern_idx ON jobs.jobtrace_rejection_hits USING btree (profile_id, kind, norm);

CREATE INDEX jobtrace_review_decisions_job_id_idx ON jobs.jobtrace_review_decisions USING btree (job_id);

CREATE INDEX jobtrace_review_decisions_profile_idx ON jobs.jobtrace_review_decisions USING btree (profile_id, created_at DESC);

CREATE INDEX jobtrace_salary_history_job_idx ON jobs.jobtrace_salary_history USING btree (job_id, valid_from DESC);

CREATE INDEX jobtrace_salary_history_market_idx ON jobs.jobtrace_salary_history USING btree (country, annual_currency, valid_from DESC);

CREATE UNIQUE INDEX jobtrace_salary_history_open_uidx ON jobs.jobtrace_salary_history USING btree (job_key) WHERE (valid_to IS NULL);

CREATE INDEX jobtrace_salary_history_title_idx ON jobs.jobtrace_salary_history USING btree (title_key, annual_currency, valid_from DESC);

CREATE INDEX jobtrace_saved_search_hits_job_id_idx ON jobs.jobtrace_saved_search_hits USING btree (job_id);

CREATE INDEX jobtrace_saved_search_hits_search_idx ON jobs.jobtrace_saved_search_hits USING btree (search_id, alerted_at DESC);

CREATE INDEX jobtrace_saved_searches_due_idx ON jobs.jobtrace_saved_searches USING btree (active, cadence, last_alert_at);

CREATE UNIQUE INDEX jobtrace_saved_searches_feed_token_uidx ON jobs.jobtrace_saved_searches USING btree (feed_token) WHERE (feed_token <> ''::text);

CREATE INDEX jobtrace_saved_searches_priority_due_idx ON jobs.jobtrace_saved_searches USING btree (priority_alerts_checked_at NULLS FIRST, id) WHERE (active AND (cadence = 'instant'::text) AND (channels = ARRAY['inbox'::text]) AND (priority_alerts_enabled_at IS NOT NULL) AND (COALESCE(webhook_url, ''::text) = ''::text));

CREATE INDEX jobtrace_saved_searches_resume_id_idx ON jobs.jobtrace_saved_searches USING btree (resume_id) WHERE (resume_id IS NOT NULL);

CREATE UNIQUE INDEX jobtrace_search_roles_default_idx ON jobs.jobtrace_search_roles USING btree (profile_id) WHERE is_default;

CREATE INDEX jobtrace_search_roles_profile_idx ON jobs.jobtrace_search_roles USING btree (profile_id, "position", created_at);

CREATE INDEX jobtrace_search_roles_resume_id_idx ON jobs.jobtrace_search_roles USING btree (resume_id) WHERE (resume_id IS NOT NULL);

CREATE INDEX jobtrace_source_health_log_source_idx ON jobs.jobtrace_source_health_log USING btree (source, polled_at DESC);

CREATE INDEX jobtrace_usage_events_window_idx ON jobs.jobtrace_usage_events USING btree (profile_id, kind, created_at DESC);

CREATE INDEX jobtrace_work_search_activities_profile_date_idx ON jobs.jobtrace_work_search_activities USING btree (profile_id, activity_date DESC, created_at DESC);

CREATE UNIQUE INDEX notification_email_outbox_dedupe_uidx ON jobs.notification_email_outbox USING btree (profile_id, COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), workspace, event, dedupe_key);

CREATE INDEX notification_email_outbox_employer_message_idx ON jobs.notification_email_outbox USING btree (employer_message_id) WHERE (employer_message_id IS NOT NULL);

CREATE INDEX notification_email_outbox_organization_id_idx ON jobs.notification_email_outbox USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX notification_email_outbox_pending_idx ON jobs.notification_email_outbox USING btree (next_attempt_at, id) WHERE ((delivered_at IS NULL) AND (dead_lettered_at IS NULL) AND (suppressed_at IS NULL));

CREATE INDEX notification_email_outbox_profile_id_idx ON jobs.notification_email_outbox USING btree (profile_id);

CREATE INDEX notification_preferences_organization_id_idx ON jobs.notification_preferences USING btree (organization_id) WHERE (organization_id IS NOT NULL);

CREATE INDEX notification_preferences_profile_id_idx ON jobs.notification_preferences USING btree (profile_id);

CREATE UNIQUE INDEX notification_preferences_scope_uidx ON jobs.notification_preferences USING btree (profile_id, COALESCE(organization_id, '00000000-0000-0000-0000-000000000000'::uuid), workspace, event, channel);

CREATE INDEX resume_ai_cache_created_idx ON jobs.resume_ai_cache USING btree (created_at);

CREATE INDEX resume_ai_cache_lookup_idx ON jobs.resume_ai_cache USING btree (resume_id, owner_profile_id, operation, created_at DESC);

CREATE INDEX resume_ai_cache_owner_idx ON jobs.resume_ai_cache USING btree (owner_profile_id);

CREATE INDEX resume_chunks_search_idx ON jobs.resume_chunks USING gin (to_tsvector('english'::regconfig, content));

CREATE INDEX resume_snapshots_owner_idx ON jobs.resume_snapshots USING btree (owner_profile_id);

CREATE INDEX resume_snapshots_resume_idx ON jobs.resume_snapshots USING btree (resume_id, created_at DESC);

CREATE INDEX resume_variants_job_idx ON jobs.resume_variants USING btree (job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX resume_variants_owner_profile_id_idx ON jobs.resume_variants USING btree (owner_profile_id);

CREATE INDEX resume_variants_resume_idx ON jobs.resume_variants USING btree (resume_id, created_at DESC);

CREATE INDEX resume_variants_resume_job_idx ON jobs.resume_variants USING btree (resume_id, job_id) WHERE (job_id IS NOT NULL);

CREATE INDEX resumes_deleted_purge_idx ON jobs.resumes USING btree (deleted_at) WHERE (deleted_at IS NOT NULL);

CREATE INDEX resumes_object_compaction_candidates ON jobs.resumes USING btree (id) WHERE ((original_file_id IS NOT NULL) AND (file_bytes IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX resumes_original_file_idx ON jobs.resumes USING btree (original_file_id) WHERE (original_file_id IS NOT NULL);

CREATE INDEX resumes_owner_idx ON jobs.resumes USING btree (owner_profile_id, created_at DESC);

CREATE INDEX resumes_owner_live_idx ON jobs.resumes USING btree (owner_profile_id, created_at DESC) WHERE (deleted_at IS NULL);

CREATE INDEX resumes_processing_lease_idx ON jobs.resumes USING btree (updated_at) WHERE (parse_status = 'processing'::text);

CREATE INDEX resumes_public_idx ON jobs.resumes USING btree (created_at DESC) WHERE (is_public = true);

CREATE INDEX resumes_search_idx ON jobs.resumes USING gin (search_vector);

CREATE UNIQUE INDEX resumes_share_slug_idx ON jobs.resumes USING btree (share_slug) WHERE (share_slug IS NOT NULL);

CREATE INDEX resumes_title_trgm_idx ON jobs.resumes USING gin (title public.gin_trgm_ops);



-- === FKS ===

ALTER TABLE ONLY jobs.companies
    ADD CONSTRAINT companies_parent_company_id_fkey FOREIGN KEY (parent_company_id) REFERENCES jobs.companies(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.company_enrichment_queue
    ADD CONSTRAINT company_enrichment_queue_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.company_events
    ADD CONSTRAINT company_events_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.company_hiring_snapshots
    ADD CONSTRAINT company_hiring_snapshots_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.company_identifiers
    ADD CONSTRAINT company_identifiers_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.company_openings
    ADD CONSTRAINT company_openings_company_slug_fkey FOREIGN KEY (company_slug) REFERENCES jobs.company_opening_stats(company_slug) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.company_revisions
    ADD CONSTRAINT company_revisions_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_assignments
    ADD CONSTRAINT employer_applicant_assignments_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_assignments
    ADD CONSTRAINT employer_applicant_assignments_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES jobs.employer_application_submissions(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_events
    ADD CONSTRAINT employer_applicant_events_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_events
    ADD CONSTRAINT employer_applicant_events_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES jobs.employer_application_submissions(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_notes
    ADD CONSTRAINT employer_applicant_notes_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_notes
    ADD CONSTRAINT employer_applicant_notes_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES jobs.employer_application_submissions(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_catalog_job_id_fkey FOREIGN KEY (catalog_job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE RESTRICT;

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_posting_id_fkey FOREIGN KEY (posting_id) REFERENCES jobs.employer_job_postings(id) ON DELETE RESTRICT;

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_private_application_id_fkey FOREIGN KEY (private_application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_application_submissions_resume_variant_id_fkey FOREIGN KEY (resume_variant_id) REFERENCES jobs.resume_variants(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_applicant_assignments
    ADD CONSTRAINT employer_assignments_submission_org_fk FOREIGN KEY (submission_id, organization_id) REFERENCES jobs.employer_application_submissions(id, organization_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_audit_records
    ADD CONSTRAINT employer_audit_records_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_company_claims
    ADD CONSTRAINT employer_company_claims_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_erp_links
    ADD CONSTRAINT employer_erp_links_employer_org_id_fkey FOREIGN KEY (employer_org_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_events
    ADD CONSTRAINT employer_events_submission_org_fk FOREIGN KEY (submission_id, organization_id) REFERENCES jobs.employer_application_submissions(id, organization_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_interviews
    ADD CONSTRAINT employer_interviews_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_interviews
    ADD CONSTRAINT employer_interviews_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES jobs.employer_application_submissions(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_interviews
    ADD CONSTRAINT employer_interviews_submission_org_fk FOREIGN KEY (submission_id, organization_id) REFERENCES jobs.employer_application_submissions(id, organization_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_job_posting_versions
    ADD CONSTRAINT employer_job_posting_versions_posting_id_fkey FOREIGN KEY (posting_id) REFERENCES jobs.employer_job_postings(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_job_postings
    ADD CONSTRAINT employer_job_postings_catalog_job_id_fkey FOREIGN KEY (catalog_job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_job_postings
    ADD CONSTRAINT employer_job_postings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_memberships
    ADD CONSTRAINT employer_memberships_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_message_threads
    ADD CONSTRAINT employer_message_threads_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_message_threads
    ADD CONSTRAINT employer_message_threads_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES jobs.employer_application_submissions(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_messages
    ADD CONSTRAINT employer_messages_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_messages
    ADD CONSTRAINT employer_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES jobs.employer_message_threads(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_messages
    ADD CONSTRAINT employer_messages_thread_org_fk FOREIGN KEY (thread_id, organization_id) REFERENCES jobs.employer_message_threads(id, organization_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_applicant_notes
    ADD CONSTRAINT employer_notes_submission_org_fk FOREIGN KEY (submission_id, organization_id) REFERENCES jobs.employer_application_submissions(id, organization_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_notifications
    ADD CONSTRAINT employer_notifications_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.employer_notifications
    ADD CONSTRAINT employer_notifications_posting_id_fkey FOREIGN KEY (posting_id) REFERENCES jobs.employer_job_postings(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_notifications
    ADD CONSTRAINT employer_notifications_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES jobs.employer_application_submissions(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_organizations
    ADD CONSTRAINT employer_organizations_catalog_company_id_fkey FOREIGN KEY (catalog_company_id) REFERENCES jobs.jobtrace_companies(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.employer_application_submissions
    ADD CONSTRAINT employer_submissions_posting_org_fk FOREIGN KEY (posting_id, organization_id) REFERENCES jobs.employer_job_postings(id, organization_id) ON DELETE RESTRICT;

ALTER TABLE ONLY jobs.employer_message_threads
    ADD CONSTRAINT employer_threads_submission_org_fk FOREIGN KEY (submission_id, organization_id) REFERENCES jobs.employer_application_submissions(id, organization_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.interview_prep_items
    ADD CONSTRAINT interview_prep_items_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES jobs.interview_prep_plans(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_ai_apply_run_answers
    ADD CONSTRAINT jobtrace_ai_apply_run_answers_run_id_fkey FOREIGN KEY (run_id) REFERENCES jobs.jobtrace_ai_apply_runs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_ai_apply_runs
    ADD CONSTRAINT jobtrace_ai_apply_runs_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_ai_apply_runs
    ADD CONSTRAINT jobtrace_ai_apply_runs_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_answer_requests
    ADD CONSTRAINT jobtrace_answer_requests_last_run_id_fkey FOREIGN KEY (last_run_id) REFERENCES jobs.jobtrace_ai_apply_runs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_application_contacts
    ADD CONSTRAINT jobtrace_application_contacts_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_application_contacts
    ADD CONSTRAINT jobtrace_application_contacts_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES jobs.jobtrace_contacts(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_application_discovery
    ADD CONSTRAINT jobtrace_application_discovery_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_application_discovery
    ADD CONSTRAINT jobtrace_application_discovery_discovery_id_fkey FOREIGN KEY (discovery_id) REFERENCES jobs.jobtrace_company_discovery(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_application_discovery
    ADD CONSTRAINT jobtrace_application_discovery_matched_job_id_fkey FOREIGN KEY (matched_job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_application_events
    ADD CONSTRAINT jobtrace_application_events_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_application_events
    ADD CONSTRAINT jobtrace_application_events_extension_token_id_fkey FOREIGN KEY (extension_token_id) REFERENCES jobs.jobtrace_extension_tokens(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_cover_letter_id_fkey FOREIGN KEY (cover_letter_id) REFERENCES jobs.jobtrace_cover_letters(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_last_extension_token_id_fkey FOREIGN KEY (last_extension_token_id) REFERENCES jobs.jobtrace_extension_tokens(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_resume_variant_id_fkey FOREIGN KEY (resume_variant_id) REFERENCES jobs.resume_variants(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_applications
    ADD CONSTRAINT jobtrace_applications_role_id_fkey FOREIGN KEY (role_id) REFERENCES jobs.jobtrace_search_roles(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_bookmarks
    ADD CONSTRAINT jobtrace_bookmarks_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_companies
    ADD CONSTRAINT jobtrace_companies_canonical_company_id_fkey FOREIGN KEY (canonical_company_id) REFERENCES jobs.companies(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_company_discovery
    ADD CONSTRAINT jobtrace_company_discovery_board_id_fkey FOREIGN KEY (board_id) REFERENCES jobs.jobtrace_companies(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_company_intel
    ADD CONSTRAINT jobtrace_company_intel_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.jobtrace_companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_company_suggestions
    ADD CONSTRAINT jobtrace_company_suggestions_promoted_company_id_fkey FOREIGN KEY (promoted_company_id) REFERENCES jobs.jobtrace_companies(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_company_watches
    ADD CONSTRAINT jobtrace_company_watches_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.jobtrace_companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_contact_touches
    ADD CONSTRAINT jobtrace_contact_touches_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_contact_touches
    ADD CONSTRAINT jobtrace_contact_touches_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES jobs.jobtrace_contacts(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_contacts
    ADD CONSTRAINT jobtrace_contacts_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.jobtrace_companies(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_cover_letters
    ADD CONSTRAINT jobtrace_cover_letters_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_dedupe_exclusions
    ADD CONSTRAINT jobtrace_dedupe_exclusions_job_id_a_fkey FOREIGN KEY (job_id_a) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_dedupe_exclusions
    ADD CONSTRAINT jobtrace_dedupe_exclusions_job_id_b_fkey FOREIGN KEY (job_id_b) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_discovery_observations
    ADD CONSTRAINT jobtrace_discovery_observations_discovery_id_fkey FOREIGN KEY (discovery_id) REFERENCES jobs.jobtrace_company_discovery(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_email_apply_operations
    ADD CONSTRAINT jobtrace_email_apply_operations_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_email_apply_operations
    ADD CONSTRAINT jobtrace_email_apply_operations_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_email_forward_outbox
    ADD CONSTRAINT jobtrace_email_forward_outbox_message_id_fkey FOREIGN KEY (message_id) REFERENCES jobs.jobtrace_email_messages(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_email_messages
    ADD CONSTRAINT jobtrace_email_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES jobs.jobtrace_email_threads(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_email_threads
    ADD CONSTRAINT jobtrace_email_threads_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_email_threads
    ADD CONSTRAINT jobtrace_email_threads_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_events
    ADD CONSTRAINT jobtrace_events_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_extension_tokens
    ADD CONSTRAINT jobtrace_extension_tokens_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES jobs.jobtrace_extension_tokens(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_fit_resume_activity
    ADD CONSTRAINT jobtrace_fit_resume_activity_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_forwarded_applications
    ADD CONSTRAINT jobtrace_forwarded_applications_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_imports
    ADD CONSTRAINT jobtrace_imports_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_interview_event_reminders
    ADD CONSTRAINT jobtrace_interview_event_reminders_event_id_fkey FOREIGN KEY (event_id) REFERENCES jobs.jobtrace_interview_events(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_interview_events
    ADD CONSTRAINT jobtrace_interview_events_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_interview_events
    ADD CONSTRAINT jobtrace_interview_events_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_interview_events
    ADD CONSTRAINT jobtrace_interview_events_source_message_id_fkey FOREIGN KEY (source_message_id) REFERENCES jobs.jobtrace_email_messages(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_interview_events
    ADD CONSTRAINT jobtrace_interview_events_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES jobs.jobtrace_email_threads(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_interview_prep_notes
    ADD CONSTRAINT jobtrace_interview_prep_notes_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_job_reports
    ADD CONSTRAINT jobtrace_job_reports_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_job_sources
    ADD CONSTRAINT jobtrace_job_sources_canonical_job_id_fkey FOREIGN KEY (canonical_job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_job_sources
    ADD CONSTRAINT jobtrace_job_sources_source_job_id_fkey FOREIGN KEY (source_job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_jobs
    ADD CONSTRAINT jobtrace_jobs_canonical_job_id_fkey FOREIGN KEY (canonical_job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_jobs
    ADD CONSTRAINT jobtrace_jobs_company_id_fkey FOREIGN KEY (company_id) REFERENCES jobs.jobtrace_companies(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_match_scores
    ADD CONSTRAINT jobtrace_match_scores_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_match_scores
    ADD CONSTRAINT jobtrace_match_scores_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_mock_interview_turns
    ADD CONSTRAINT jobtrace_mock_interview_turns_interview_id_fkey FOREIGN KEY (interview_id) REFERENCES jobs.jobtrace_mock_interviews(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_mock_interviews
    ADD CONSTRAINT jobtrace_mock_interviews_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_mock_interviews
    ADD CONSTRAINT jobtrace_mock_interviews_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_mock_interviews
    ADD CONSTRAINT jobtrace_mock_interviews_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_notifications
    ADD CONSTRAINT jobtrace_notifications_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_notifications
    ADD CONSTRAINT jobtrace_notifications_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_oauth_codes
    ADD CONSTRAINT jobtrace_oauth_codes_client_id_fkey FOREIGN KEY (client_id) REFERENCES jobs.jobtrace_oauth_clients(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_oauth_tokens
    ADD CONSTRAINT jobtrace_oauth_tokens_client_id_fkey FOREIGN KEY (client_id) REFERENCES jobs.jobtrace_oauth_clients(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_observations
    ADD CONSTRAINT jobtrace_observations_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_offers
    ADD CONSTRAINT jobtrace_offers_application_id_fkey FOREIGN KEY (application_id) REFERENCES jobs.jobtrace_applications(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_rejection_hits
    ADD CONSTRAINT jobtrace_rejection_hits_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_review_decisions
    ADD CONSTRAINT jobtrace_review_decisions_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_salary_history
    ADD CONSTRAINT jobtrace_salary_history_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_saved_search_hits
    ADD CONSTRAINT jobtrace_saved_search_hits_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_saved_search_hits
    ADD CONSTRAINT jobtrace_saved_search_hits_search_id_fkey FOREIGN KEY (search_id) REFERENCES jobs.jobtrace_saved_searches(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.jobtrace_saved_searches
    ADD CONSTRAINT jobtrace_saved_searches_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.jobtrace_search_roles
    ADD CONSTRAINT jobtrace_search_roles_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.notification_email_outbox
    ADD CONSTRAINT notification_email_outbox_employer_message_id_fkey FOREIGN KEY (employer_message_id) REFERENCES jobs.employer_messages(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.notification_email_outbox
    ADD CONSTRAINT notification_email_outbox_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.notification_preferences
    ADD CONSTRAINT notification_preferences_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES jobs.employer_organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.resume_ai_cache
    ADD CONSTRAINT resume_ai_cache_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.resume_chunks
    ADD CONSTRAINT resume_chunks_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.resume_hosted_draft_leases
    ADD CONSTRAINT resume_hosted_draft_leases_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.resume_snapshots
    ADD CONSTRAINT resume_snapshots_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE CASCADE;

ALTER TABLE ONLY jobs.resume_variants
    ADD CONSTRAINT resume_variants_job_id_fkey FOREIGN KEY (job_id) REFERENCES jobs.jobtrace_jobs(id) ON DELETE SET NULL;

ALTER TABLE ONLY jobs.resume_variants
    ADD CONSTRAINT resume_variants_resume_id_fkey FOREIGN KEY (resume_id) REFERENCES jobs.resumes(id) ON DELETE CASCADE;



-- === FUNCS ===

SET LOCAL check_function_bodies = false;

CREATE FUNCTION jobs.capture_jobtrace_salary_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  captured_at timestamptz := clock_timestamp();
  open_id bigint;
  open_fingerprint text;
  next_title_key text;
  next_source text;
  next_method text;
  next_job_key text;
  next_min integer;
  next_max integer;
  next_fingerprint text;
  next_close_reason text;
  company_label text;
begin
  if tg_op = 'DELETE' then
    next_job_key := old.company_id::text || ':' || old.external_id;
    update jobs.jobtrace_salary_history
    set valid_to = captured_at,
        last_observed_at = captured_at,
        closed_reason = 'inactive'
    where job_key = next_job_key and valid_to is null;
    return old;
  end if;

  next_job_key := new.company_id::text || ':' || new.external_id;
  select h.id, h.fingerprint
  into open_id, open_fingerprint
  from jobs.jobtrace_salary_history h
  where (h.job_id = new.id or h.job_key = next_job_key)
    and h.valid_to is null
  order by h.id desc
  limit 1
  for update;

  if new.hidden or new.status <> 'active'
     or (coalesce(new.salary_min, 0) <= 0 and coalesce(new.salary_max, 0) <= 0)
     or btrim(coalesce(new.salary_currency, '')) = '' then
    if open_id is not null then
      next_close_reason := case
        when new.hidden then 'hidden'
        when new.status <> 'active' then 'inactive'
        else 'removed'
      end;
      update jobs.jobtrace_salary_history
      set valid_to = captured_at,
          last_observed_at = captured_at,
          closed_reason = next_close_reason
      where id = open_id;
    end if;
    return new;
  end if;

  next_min := new.salary_min;
  next_max := new.salary_max;
  if (next_min is null and next_max is null)
     or (next_min is not null and next_min <= 0)
     or (next_max is not null and next_max <= 0)
     or (next_min is not null and next_max is not null and next_min > next_max) then
    if open_id is not null then
      update jobs.jobtrace_salary_history
      set valid_to = captured_at,
          last_observed_at = captured_at,
          closed_reason = 'removed'
      where id = open_id;
    end if;
    return new;
  end if;

  next_title_key := jobs.job_salary_title_key(new.title, new.role);
  next_source := case
    when new.comp_source in ('posting', 'extension') then new.comp_source
    else 'first_party'
  end;
  next_method := case next_source
    when 'posting' then 'posting_disclosure'
    when 'extension' then 'extension_capture'
    else 'first_party_structured'
  end;
  next_fingerprint := md5(concat_ws(
    chr(31),
    new.company_id::text,
    new.title,
    next_title_key,
    new.role,
    new.location,
    jobs.job_country(new.location, new.remote),
    new.work_mode,
    new.employment_type,
    new.seniority,
    coalesce(new.posted_at::text, ''),
    new.first_seen_at::text,
    coalesce(new.comp_min::text, ''),
    coalesce(new.comp_max::text, ''),
    new.comp_currency,
    new.comp_unit,
    next_source,
    coalesce(next_min::text, ''),
    coalesce(next_max::text, ''),
    upper(btrim(new.salary_currency))
  ));

  if open_id is not null and open_fingerprint = next_fingerprint then
    update jobs.jobtrace_salary_history
    set last_observed_at = captured_at,
        observation_count = observation_count + 1
    where id = open_id;
    return new;
  end if;

  if open_id is not null then
    update jobs.jobtrace_salary_history
    set valid_to = captured_at,
        last_observed_at = captured_at,
        closed_reason = 'changed'
    where id = open_id;
  end if;

  select c.name into company_label
  from jobs.jobtrace_companies c
  where c.id = new.company_id;

  insert into jobs.jobtrace_salary_history (
    job_id, job_key, company_id, company_name, title, title_key, role, location, country,
    work_mode, employment_type, seniority, posted_at, first_seen_at,
    source_min, source_max, source_currency, source_unit, source,
    extraction_method, annual_min, annual_max, annual_currency, fingerprint,
    valid_from, first_observed_at, last_observed_at
  ) values (
    new.id, next_job_key, new.company_id, company_label, new.title, next_title_key, new.role,
    new.location, jobs.job_country(new.location, new.remote),
    new.work_mode, new.employment_type, new.seniority, new.posted_at,
    new.first_seen_at, new.comp_min, new.comp_max, new.comp_currency,
    new.comp_unit, next_source, next_method, next_min, next_max,
    upper(btrim(new.salary_currency)), next_fingerprint, captured_at,
    captured_at, captured_at
  );
  return new;
end;
$$;

CREATE FUNCTION jobs.enforce_resume_retained_storage() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  added_bytes bigint := coalesce(octet_length(new.file_bytes), 0);
  retained_bytes bigint;
  retained_count bigint;
begin
  if tg_op = 'UPDATE' then
    -- Object compaction keeps the logical source size and consumes no new space.
    if new.file_bytes is null then return new; end if;
    added_bytes := added_bytes - old.file_size_bytes;
  end if;
  if tg_op = 'UPDATE' and added_bytes <= 0 then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('jobs.resume_quota:' || new.owner_profile_id::text, 0));
  select coalesce(sum(file_size_bytes),0), count(*) into retained_bytes, retained_count
    from jobs.resumes where owner_profile_id=new.owner_profile_id;
  if tg_op = 'INSERT' and retained_count >= 64 then
    raise exception using errcode='P0001',message='resume_retained_limit_reached',
      detail='At most 64 source resumes, including trash, may be retained per account.';
  end if;
  if retained_bytes + added_bytes > 536870912 then
    raise exception using errcode='P0001',message='resume_storage_limit_reached',
      detail='Retained original resume files, including trash, may not exceed 512 MiB per account.';
  end if;
  return new;
end;
$$;

CREATE FUNCTION jobs.enforce_resume_source_limit() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  source_limit integer;
begin
  if new.deleted_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.deleted_at is null then
      return new;
    end if;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('jobs.resume_quota:' || new.owner_profile_id::text, 0)
  );
  source_limit := coalesce(nullif(current_setting('linearbits.resume_source_limit', true), '')::integer, 4);
  if source_limit < 1 then
    source_limit := 4;
  end if;
  if (
    select count(*)
    from jobs.resumes
    where owner_profile_id = new.owner_profile_id
      and deleted_at is null
      and id <> new.id
  ) >= source_limit then
    raise exception using
      errcode = 'P0001',
      message = 'resume_limit_reached',
      detail = format('A profile may store at most %s source resumes.', source_limit);
  end if;
  return new;
end;
$$;

CREATE FUNCTION jobs.enforce_resume_source_size() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  actual_size integer := coalesce(octet_length(new.file_bytes), 0);
begin
  if new.file_bytes is null and new.original_file_id is not null and tg_op = 'UPDATE' then
    new.file_size_bytes := old.file_size_bytes;
  else
    new.file_size_bytes := actual_size;
  end if;
  if actual_size > 26214400 and (tg_op = 'INSERT' or new.file_bytes is distinct from old.file_bytes) then
    raise exception using errcode = '23514', message = 'resume_source_too_large',
      detail = 'New or replacement resume sources may not exceed 25 MiB.';
  end if;
  return new;
end;
$$;

CREATE FUNCTION jobs.enqueue_application_company_discovery() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  employer text;
  discovery uuid;
begin
  select coalesce(nullif(trim(new.job_company), ''), c.name)
    into employer from (select 1) seed
    left join jobs.jobtrace_jobs j on j.id = new.job_id
    left join jobs.jobtrace_companies c on c.id = j.company_id;
  if employer is null or lower(employer) in ('', 'unknown', 'employer') then
    return new;
  end if;
  insert into jobs.jobtrace_company_discovery(company_key, company_name)
    values (lower(regexp_replace(trim(employer), '\s+', ' ', 'g')), left(employer, 300))
    on conflict (company_key) do update set updated_at = now()
    returning id into discovery;
  if coalesce(new.capture_payload->>'companyWebsite', new.detection_payload->'insights'->>'companyDomain', '') <> '' then
    update jobs.jobtrace_company_discovery
    set state = 'queued', next_attempt_at = now(), attempts = 0
    where id = discovery and state in ('needs_website', 'retry')
      and (last_checked_at is null or last_checked_at < now() - interval '1 hour');
  end if;
  insert into jobs.jobtrace_application_discovery(application_id, discovery_id)
    values (new.id, discovery)
    on conflict (application_id) do update set discovery_id = excluded.discovery_id,
      matched_job_id = case when jobtrace_application_discovery.discovery_id = excluded.discovery_id
        then jobtrace_application_discovery.matched_job_id end
    where jobtrace_application_discovery.discovery_id <> excluded.discovery_id;
  return new;
end;
$$;

CREATE FUNCTION jobs.fx_country_currency(country text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  select case lower(trim(coalesce(country, '')))
    when 'united states' then 'USD' when 'united kingdom' then 'GBP' when 'canada' then 'CAD'
    when 'australia' then 'AUD' when 'new zealand' then 'NZD' when 'switzerland' then 'CHF'
    when 'sweden' then 'SEK' when 'norway' then 'NOK' when 'denmark' then 'DKK'
    when 'poland' then 'PLN' when 'czech republic' then 'CZK' when 'czechia' then 'CZK'
    when 'hungary' then 'HUF' when 'romania' then 'RON' when 'india' then 'INR'
    when 'japan' then 'JPY' when 'china' then 'CNY' when 'hong kong' then 'HKD'
    when 'singapore' then 'SGD' when 'south korea' then 'KRW' when 'taiwan' then 'TWD'
    when 'brazil' then 'BRL' when 'mexico' then 'MXN' when 'argentina' then 'ARS'
    when 'colombia' then 'COP' when 'chile' then 'CLP' when 'israel' then 'ILS'
    when 'united arab emirates' then 'AED' when 'saudi arabia' then 'SAR'
    when 'south africa' then 'ZAR' when 'nigeria' then 'NGN' when 'philippines' then 'PHP'
    when 'indonesia' then 'IDR' when 'malaysia' then 'MYR' when 'thailand' then 'THB'
    when 'vietnam' then 'VND' when 'turkey' then 'TRY' when 'ukraine' then 'UAH'
    when 'austria' then 'EUR' when 'belgium' then 'EUR' when 'croatia' then 'EUR'
    when 'cyprus' then 'EUR' when 'estonia' then 'EUR' when 'finland' then 'EUR'
    when 'france' then 'EUR' when 'germany' then 'EUR' when 'greece' then 'EUR'
    when 'ireland' then 'EUR' when 'italy' then 'EUR' when 'latvia' then 'EUR'
    when 'lithuania' then 'EUR' when 'luxembourg' then 'EUR' when 'malta' then 'EUR'
    when 'netherlands' then 'EUR' when 'portugal' then 'EUR' when 'slovakia' then 'EUR'
    when 'slovenia' then 'EUR' when 'spain' then 'EUR'
    else ''
  end
$$;

CREATE FUNCTION jobs.job_country(location text, is_remote boolean) RETURNS text
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    AS $_$
declare
  -- Keep in step with usStateISOCollisions in ingest/us_gate.go.
  collision_codes constant text[] := array['CA','IN','DE','IL','AR','CO','ID'];
  explicit_aliases constant text[] := array[
    'united states of america','usa','us','u.s.','u.s.a.','america',
    'uk','u.k.','england','scotland','wales','great britain','britain',
    'deutschland','españa','the netherlands','holland','brasil',
    'méxico','polska','italia','uae','türkiye','korea','czech republic'
  ];
  raw text := btrim(coalesce(location, ''));
  site text;
  code_only text;
  collision_code text;
  expected_country text;
  unwrapped_site text;
  country text;
  part text;
  part_country text;
  explicitly_named boolean;
  first_country text := '';
begin
  if raw = '' then
    return '';
  end if;
  if raw ~* '\munited states( of america)?\M|(^|[^[:alnum:]])(usa|u\.s\.a?\.?)([^[:alnum:]]|$)'
     or raw ~ '\mUS\M' then
    return 'United States';
  end if;

  foreach site in array regexp_split_to_array(raw, '[;|]') loop
    site := btrim(site);
    if site = '' then
      continue;
    end if;
    code_only := regexp_replace(
      regexp_replace(upper(site), '\m(FULLY|REMOTE([ -](FIRST|FRIENDLY|ELIGIBLE|OK))?|HYBRID|ON[ -]?SITE|ANYWHERE|WORLDWIDE|WFH|WORK FROM HOME|HOME[ -]?BASED)\M', ' ', 'g'),
      '[[:space:]()·•–—:,/+\-]+', '', 'g'
    );
    if code_only = any(collision_codes) then
      continue;
    end if;
    -- Parentheses do not prove an ISO country: "Chicago (IL)" is ambiguous.
    -- Let a known city or an explicit country name identify it instead.
    unwrapped_site := regexp_replace(
      site, '\([[:space:]]*(' || array_to_string(collision_codes, '|') || ')[[:space:]]*\)', '', 'gi'
    );
    unwrapped_site := regexp_replace(
      unwrapped_site,
      '^[[:space:]]*(' || array_to_string(collision_codes, '|') || ')[[:space:]]*[,/–—-][[:space:]]*',
      '', 'i'
    );
    country := jobs.job_country_site(unwrapped_site, is_remote);
    collision_code := upper(coalesce(
      substring(site from '\([[:space:]]*(' || array_to_string(collision_codes, '|') || ')[[:space:]]*\)'),
      substring(site from '^[[:space:]]*(' || array_to_string(collision_codes, '|') || ')[[:space:]]*[,/–—-]')
    ));
    if collision_code is not null then
      expected_country := case collision_code
        when 'CA' then 'Canada' when 'IN' then 'India'
        when 'DE' then 'Germany' when 'IL' then 'Israel'
        when 'AR' then 'Argentina' when 'CO' then 'Colombia'
        when 'ID' then 'Indonesia' else '' end;
      explicitly_named := false;
      foreach part in array regexp_split_to_array(unwrapped_site, '[,/|·•]') loop
        part := btrim(part);
        part_country := jobs.job_country_site(part, is_remote);
        if part_country <> '' and
           (lower(part) = lower(part_country)
            or lower(part) = any(explicit_aliases)
            or (part_country = 'United States' and upper(part) ~ '^[A-Z]{2}$'
                and not upper(part) = any(collision_codes))) then
          country := part_country;
          explicitly_named := true;
          exit;
        end if;
      end loop;
      if not explicitly_named and country <> expected_country then
        country := '';
      end if;
    end if;
    if country = 'United States' then
      return country;
    end if;
    if first_country = '' and country <> '' then
      first_country := country;
    end if;
  end loop;
  return first_country;
end;
$_$;

CREATE FUNCTION jobs.job_country_site(location text, is_remote boolean) RETURNS text
    LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
    AS $_$
declare
  aliases constant jsonb := '{
    "united states":"United States","united states of america":"United States",
    "usa":"United States","us":"United States","u.s.":"United States",
    "u.s.a.":"United States","america":"United States",
    "united kingdom":"United Kingdom","uk":"United Kingdom","u.k.":"United Kingdom",
    "england":"United Kingdom","scotland":"United Kingdom","wales":"United Kingdom",
    "great britain":"United Kingdom","britain":"United Kingdom",
    "germany":"Germany","deutschland":"Germany","canada":"Canada","france":"France",
    "spain":"Spain","españa":"Spain","netherlands":"Netherlands",
    "the netherlands":"Netherlands","holland":"Netherlands","ireland":"Ireland",
    "india":"India","australia":"Australia","new zealand":"New Zealand",
    "singapore":"Singapore","japan":"Japan","china":"China","brazil":"Brazil",
    "brasil":"Brazil","mexico":"Mexico","méxico":"Mexico","poland":"Poland",
    "polska":"Poland","portugal":"Portugal","italy":"Italy","italia":"Italy",
    "sweden":"Sweden","norway":"Norway","denmark":"Denmark","finland":"Finland",
    "switzerland":"Switzerland","austria":"Austria","belgium":"Belgium",
    "united arab emirates":"United Arab Emirates","uae":"United Arab Emirates",
    "israel":"Israel","south africa":"South Africa","argentina":"Argentina",
    "colombia":"Colombia","chile":"Chile","romania":"Romania","ukraine":"Ukraine",
    "turkey":"Turkey","türkiye":"Turkey","south korea":"South Korea",
    "korea":"South Korea","philippines":"Philippines","indonesia":"Indonesia",
    "vietnam":"Vietnam","thailand":"Thailand","hong kong":"Hong Kong",
    "czech republic":"Czechia","czechia":"Czechia","greece":"Greece",
    "hungary":"Hungary","estonia":"Estonia","lithuania":"Lithuania",
    "latvia":"Latvia","bulgaria":"Bulgaria","egypt":"Egypt","nigeria":"Nigeria",
    "kenya":"Kenya","pakistan":"Pakistan","bangladesh":"Bangladesh"
  }'::jsonb;
  iso_codes constant jsonb := '{
    "US":"United States","GB":"United Kingdom","UK":"United Kingdom","DE":"Germany",
    "CA":"Canada","FR":"France","ES":"Spain","NL":"Netherlands","IE":"Ireland",
    "IN":"India","AU":"Australia","NZ":"New Zealand","SG":"Singapore","JP":"Japan",
    "CN":"China","BR":"Brazil","MX":"Mexico","PL":"Poland","PT":"Portugal",
    "IT":"Italy","SE":"Sweden","NO":"Norway","DK":"Denmark","FI":"Finland",
    "CH":"Switzerland","AT":"Austria","BE":"Belgium","AE":"United Arab Emirates",
    "IL":"Israel","ZA":"South Africa","AR":"Argentina","CO":"Colombia","CL":"Chile",
    "RO":"Romania","UA":"Ukraine","TR":"Turkey","KR":"South Korea","PH":"Philippines",
    "ID":"Indonesia","VN":"Vietnam","TH":"Thailand","HK":"Hong Kong","CZ":"Czechia",
    "GR":"Greece","HU":"Hungary","EE":"Estonia","LT":"Lithuania","LV":"Latvia",
    "BG":"Bulgaria","EG":"Egypt","NG":"Nigeria","KE":"Kenya","PK":"Pakistan",
    "BD":"Bangladesh"
  }'::jsonb;
  cities constant jsonb := '{
    "london":"United Kingdom","manchester":"United Kingdom","edinburgh":"United Kingdom",
    "birmingham":"United Kingdom","paris":"France","lyon":"France","berlin":"Germany",
    "munich":"Germany","münchen":"Germany","munchen":"Germany","hamburg":"Germany",
    "frankfurt":"Germany","cologne":"Germany","köln":"Germany","koln":"Germany",
    "stuttgart":"Germany","düsseldorf":"Germany","dusseldorf":"Germany",
    "leipzig":"Germany","dresden":"Germany","hannover":"Germany",
    "nuremberg":"Germany","nürnberg":"Germany","nurnberg":"Germany",
    "heidelberg":"Germany","karlsruhe":"Germany","mannheim":"Germany",
    "bremen":"Germany","dortmund":"Germany","essen":"Germany","bonn":"Germany",
    "aachen":"Germany","garching":"Germany",
    "amsterdam":"Netherlands","rotterdam":"Netherlands","dublin":"Ireland",
    "toronto":"Canada","vancouver":"Canada","montreal":"Canada","montréal":"Canada",
    "calgary":"Canada","ottawa":"Canada","mississauga":"Canada",
    "sydney":"Australia","melbourne":"Australia","brisbane":"Australia","perth":"Australia",
    "tokyo":"Japan","osaka":"Japan","singapore":"Singapore","hong kong":"Hong Kong",
    "seoul":"South Korea","mumbai":"India","bangalore":"India","bengaluru":"India",
    "delhi":"India","new delhi":"India","hyderabad":"India","chennai":"India","pune":"India",
    "shanghai":"China","beijing":"China","shenzhen":"China","mexico city":"Mexico",
    "são paulo":"Brazil","sao paulo":"Brazil","auckland":"New Zealand","wellington":"New Zealand",
    "stockholm":"Sweden","oslo":"Norway","copenhagen":"Denmark","helsinki":"Finland",
    "zurich":"Switzerland","vienna":"Austria","brussels":"Belgium","warsaw":"Poland",
    "prague":"Czechia","athens":"Greece","budapest":"Hungary","bucharest":"Romania",
    "lisbon":"Portugal","madrid":"Spain","barcelona":"Spain","rome":"Italy","milan":"Italy",
    "dubai":"United Arab Emirates","tel aviv":"Israel","jerusalem":"Israel","haifa":"Israel",
    "buenos aires":"Argentina","córdoba":"Argentina","cordoba":"Argentina",
    "mendoza":"Argentina","rosario":"Argentina",
    "bogotá":"Colombia","bogota":"Colombia","medellín":"Colombia","medellin":"Colombia",
    "cali":"Colombia","jakarta":"Indonesia","bandung":"Indonesia","surabaya":"Indonesia",
    "johannesburg":"South Africa","cairo":"Egypt","nairobi":"Kenya","lagos":"Nigeria"
  }'::jsonb;
  collisions constant jsonb := '{
    "CA":"Canada","IN":"India","DE":"Germany","IL":"Israel",
    "AR":"Argentina","CO":"Colombia","ID":"Indonesia"
  }'::jsonb;
  states constant text[] := array[
    'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA',
    'KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
    'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
    'VA','WA','WV','WI','WY','DC'
  ];
  ca_provinces constant text[] := array[
    'ON','BC','AB','MB','SK','QC','NB','NS','PE','NL','NT','YT','NU'
  ];
  raw text := btrim(coalesce(location, ''));
  tokens text[];
  token text;
  state_code text;
  prior text;
  prior_code text;
  prior_parts text[];
  part text;
  bigram text;
  part_hit text;
  city_hit text;
  iso_country text;
  pidx integer;
  idx integer;
  j integer;
  collision text;
  cleaned text;
begin
  if raw <> '' then
    tokens := regexp_split_to_array(
      replace(replace(raw, '(', ','), ')', ','),
      '[,/|·•;]|[[:space:]]+[-–—][[:space:]]+'
    );
    for idx in reverse array_length(tokens, 1)..1 loop
      token := lower(btrim(tokens[idx]));
      if token = '' then
        continue;
      end if;
      if aliases ? token then
        return aliases ->> token;
      end if;
      -- "Remote in USA", "US only", "remote in Canada": drop work-mode and
      -- eligibility words around a country name.
      cleaned := regexp_replace(
        regexp_replace(token, '^((fully[[:space:]]+remote|remote|hybrid|on-?[[:space:]]?site|based[[:space:]]+in|located[[:space:]]+in|in)[[:space:]]+)+', ''),
        '([[:space:]]+(only|preferred|hybrid|remote|on-?[[:space:]]?site|based|considered))+$', ''
      );
      if cleaned <> token and aliases ? cleaned then
        return aliases ->> cleaned;
      end if;
      state_code := upper(regexp_replace(token, '[^a-z]', '', 'g'));
      if state_code = '' then
        continue;
      end if;

      -- USPS/ISO collisions: CA, IN, DE, IL, AR, CO, ID.
      collision := null;
      iso_country := collisions ->> state_code;
      if iso_country is not null then
        for j in 1..idx-1 loop
          prior := lower(btrim(tokens[j]));
          if prior = '' then
            continue;
          end if;
          if state_code = 'CA' then
            prior_code := upper(regexp_replace(prior, '[^a-z]', '', 'g'));
            if prior_code = any(ca_provinces) then
              collision := 'Canada';
              exit;
            end if;
          end if;
          if (cities ->> prior) = iso_country then
            collision := iso_country;
            exit;
          end if;
          prior_parts := regexp_split_to_array(prior, '[[:space:]./]+');
          city_hit := null;
          for pidx in 1..coalesce(array_length(prior_parts, 1), 0) loop
            part := btrim(prior_parts[pidx]);
            if part = '' then
              continue;
            end if;
            part_hit := null;
            if pidx < array_length(prior_parts, 1) then
              bigram := part || ' ' || btrim(prior_parts[pidx + 1]);
              if cities ? bigram then
                part_hit := cities ->> bigram;
              end if;
            end if;
            if part_hit is null and cities ? part then
              part_hit := cities ->> part;
            end if;
            if part_hit is null then
              continue;
            end if;
            if city_hit is not null and city_hit <> part_hit then
              city_hit := null;
              exit;
            end if;
            city_hit := part_hit;
          end loop;
          if city_hit = iso_country then
            collision := iso_country;
            exit;
          end if;
        end loop;

        if collision is null then
          if idx < 2 then
            collision := iso_country;
          elsif raw ~* ('\(\s*' || state_code || '\s*\)') then
            -- Parenthetical ISO (EU ATS); US ATS usually uses "City, ST".
            collision := iso_country;
          else
            collision := 'United States';
          end if;
        end if;
      end if;
      if collision is not null then
        return collision;
      end if;

      if iso_codes ? state_code then
        return iso_codes ->> state_code;
      end if;
      if state_code = any(states) then
        return 'United States';
      end if;
    end loop;

    token := lower(raw);
    if aliases ? token then
      return aliases ->> token;
    end if;

    for idx in 1..coalesce(array_length(tokens, 1), 0) loop
      prior := lower(btrim(tokens[idx]));
      if prior = '' then
        continue;
      end if;
      if cities ? prior then
        return cities ->> prior;
      end if;
      prior_parts := regexp_split_to_array(prior, '[[:space:]./]+');
      city_hit := null;
      for pidx in 1..coalesce(array_length(prior_parts, 1), 0) loop
        part := btrim(prior_parts[pidx]);
        if part = '' then
          continue;
        end if;
        part_hit := null;
        if pidx < array_length(prior_parts, 1) then
          bigram := part || ' ' || btrim(prior_parts[pidx + 1]);
          if cities ? bigram then
            part_hit := cities ->> bigram;
          end if;
        end if;
        if part_hit is null and cities ? part then
          part_hit := cities ->> part;
        end if;
        if part_hit is null then
          continue;
        end if;
        if city_hit is not null and city_hit <> part_hit then
          city_hit := null;
          exit;
        end if;
        city_hit := part_hit;
      end loop;
      if city_hit is not null then
        return city_hit;
      end if;
    end loop;
  end if;
  -- Free text that still names the US ("REMOTE (US only, Central Time
  -- hours)", "Remote (U.S. Eastern/Central Time)") or a "City, ST" pair
  -- inside a longer phrase ("Based in Austin, TX but remote-first").
  if raw ~* '\munited states\M|(^|[^[:alnum:]])(usa|u\.s\.a?\.?)([^[:alnum:]]|$)'
     or raw ~ '\mUS\M'
     or raw ~ ',[[:space:]]*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\M' then
    return 'United States';
  end if;
  -- Unknown is '', never a pseudo-country: remote-ness lives in remote and
  -- work_mode. is_remote stays in the signature for existing callers.
  return '';
end;
$_$;

CREATE FUNCTION jobs.job_salary_seniority(job_title text, stored_seniority text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  select case
    when lower(btrim(coalesce(stored_seniority, ''))) in ('intern', 'internship') then 'intern'
    when lower(btrim(coalesce(stored_seniority, ''))) in ('entry', 'entry level', 'entry-level') then 'entry'
    when lower(btrim(coalesce(stored_seniority, ''))) in ('junior', 'jr') then 'junior'
    when lower(btrim(coalesce(stored_seniority, ''))) in ('mid', 'mid level', 'mid-level', 'intermediate') then 'mid'
    when lower(btrim(coalesce(stored_seniority, ''))) in ('manager', 'management') then 'manager'
    when lower(btrim(coalesce(stored_seniority, ''))) in ('senior', 'sr') then 'senior'
    when lower(btrim(coalesce(stored_seniority, ''))) = 'lead' then 'lead'
    when lower(btrim(coalesce(stored_seniority, ''))) = 'staff' then 'staff'
    when lower(btrim(coalesce(stored_seniority, ''))) = 'principal' then 'principal'
    when lower(btrim(coalesce(stored_seniority, ''))) in ('director', 'head') then 'director'
    when lower(btrim(coalesce(stored_seniority, ''))) in ('executive', 'vp', 'vice president', 'chief', 'c-level') then 'executive'
    when coalesce(job_title, '') ~* '\m(vice[ -]president|vp|chief|c[- ]level)\M' then 'executive'
    when coalesce(job_title, '') ~* '\m(director|head of)\M' then 'director'
    when coalesce(job_title, '') ~* '\mprincipal\M' then 'principal'
    when coalesce(job_title, '') ~* '\mstaff\M' then 'staff'
    when coalesce(job_title, '') ~* '\mlead\M' then 'lead'
    when coalesce(job_title, '') ~* '\m(senior|sr)\M' then 'senior'
    when coalesce(job_title, '') ~* '\mmanager\M' then 'manager'
    when coalesce(job_title, '') ~* '\m(mid[ -]level|intermediate)\M' then 'mid'
    when coalesce(job_title, '') ~* '\m(junior|jr)\M' then 'junior'
    when coalesce(job_title, '') ~* '\m(entry[ -]level|graduate)\M' then 'entry'
    when coalesce(job_title, '') ~* '\m(intern|internship)\M' then 'intern'
    else 'unspecified'
  end
$$;

CREATE FUNCTION jobs.job_salary_title_key(job_title text, job_role text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  select coalesce(
    nullif(
      btrim(regexp_replace(
        regexp_replace(
          lower(btrim(coalesce(job_title, ''))),
          '[^[:alnum:]+#./]+',
          ' ',
          'g'
        ),
        '[[:space:]]+',
        ' ',
        'g'
      )),
      ''
    ),
    nullif(lower(btrim(coalesce(job_role, ''))), ''),
    'other'
  )
$$;

CREATE FUNCTION jobs.job_salary_work_mode(external_id text, stored_work_mode text, is_remote boolean, job_title text, job_location text, job_description text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  select case
    when coalesce(external_id, '') like 'employer:%'
      and lower(btrim(coalesce(stored_work_mode, ''))) in ('remote', 'hybrid', 'on_site')
      then lower(btrim(stored_work_mode))
    when lower(btrim(coalesce(stored_work_mode, ''))) = 'hybrid'
      or coalesce(job_location, '') ~* '\mhybrid\M'
      or (coalesce(job_title, '') || ' ' || coalesce(job_description, ''))
        ~* '\mhybrid[ -](role|position|schedule|work)\M'
      then 'hybrid'
    when lower(btrim(coalesce(stored_work_mode, ''))) = 'remote'
      or coalesce(is_remote, false)
      or coalesce(job_location, '') ~* '\mremote\M'
      or (coalesce(job_title, '') || ' ' || coalesce(job_description, ''))
        ~* '\m(fully[ -]remote|remote[ -](role|position)|work remotely)\M'
      then 'remote'
    when coalesce(job_location, '') ~* '\m(on[ -]?site|onsite|in[ -]office)\M'
      or (coalesce(job_title, '') || ' ' || coalesce(job_description, ''))
        ~* '\m(on[ -]?site|onsite|in[ -]office)[ -](role|position|schedule|work)\M'
      then 'on_site'
    else 'unspecified'
  end
$$;

CREATE FUNCTION jobs.job_source_priority(provider text) RETURNS integer
    LANGUAGE sql IMMUTABLE
    AS $$
  select case lower(coalesce(provider, ''))
    when 'greenhouse' then 100
    when 'lever' then 100
    when 'ashby' then 100
    when 'workable' then 100
    when 'recruitee' then 100
    when 'smartrecruiters' then 100
    when 'workday' then 100
    when 'rippling' then 100
    when 'gem' then 100
    when 'breezy' then 100
    when 'personio' then 100
    when 'bamboohr' then 100
    when 'eightfold' then 100
    when 'oraclehcm' then 100
    when 'amazon' then 100
    when 'atlassian' then 100
    when 'successfactors' then 100
    when 'pinpoint' then 100
    when 'teamtailor' then 100
    when 'dover' then 100
    when 'jazzhr' then 100
    when 'jobvite' then 100
    when 'comeet' then 100
    when 'career_jsonld' then 90
    when 'manual' then 85
    when 'simplify_newgrad' then 70
    when 'simplify_internships' then 70
    when 'usajobs' then 70
    when 'yc_jobs' then 65
    when 'hn_whoishiring' then 60
    when 'hn_jobs' then 60
    else 30
  end;
$$;

CREATE FUNCTION jobs.jobtrace_board_employer(board uuid) RETURNS uuid
    LANGUAGE plpgsql STABLE PARALLEL SAFE
    AS $$
declare
  canon uuid;
  employer uuid;
begin
  select b.canonical_company_id into canon
  from jobs.jobtrace_companies b
  where b.id = board;
  if canon is null then
    return board;
  end if;
  select e.employer_id into employer
  from jobs.jobtrace_board_employers e
  where e.canonical_company_id = canon and e.board_id = board;
  return coalesce(employer, board);
end
$$;

CREATE FUNCTION jobs.jobtrace_citizenship_barred(details text, work_restrictions text[], link_out boolean, country text, barred text[], citizen_of text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  select coalesce(work_restrictions, '{}'::text[]) && coalesce(barred, '{}'::text[])
      or (coalesce(country, '') <> ''
          and country <> all(coalesce(citizen_of, '{}'::text[]))
          and ('citizenship:any' = any(coalesce(work_restrictions, '{}'::text[]))
               or jobs.jobtrace_restrictions_unread(details, work_restrictions, link_out)))
$$;

CREATE FUNCTION jobs.jobtrace_employer_board_ids(board_ids uuid[]) RETURNS uuid[]
    LANGUAGE plpgsql STABLE PARALLEL SAFE
    AS $$
declare
  canons uuid[];
  result uuid[];
begin
  if coalesce(array_length(board_ids, 1), 0) = 0 then
    return '{}'::uuid[];
  end if;
  select coalesce(array_agg(distinct b.canonical_company_id), '{}'::uuid[]) into canons
  from jobs.jobtrace_companies b
  where b.id = any(board_ids) and b.canonical_company_id is not null;
  with scoped as materialized (
    select e.board_id, e.employer_id
    from jobs.jobtrace_board_employers e
    where e.canonical_company_id = any(canons)
  )
  select coalesce(array_agg(distinct x.id), '{}'::uuid[]) into result
  from (
    select unnest(board_ids) as id
    union
    select s.board_id
    from scoped s
    where s.employer_id in (
      select g.employer_id from scoped g where g.board_id = any(board_ids))
  ) x;
  return result;
end
$$;

CREATE FUNCTION jobs.jobtrace_employer_board_ids_named(names text[]) RETURNS uuid[]
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$
  select jobs.jobtrace_employer_board_ids(array(
    select b.id
    from jobs.jobtrace_companies b
    where lower(b.slug) = any(names) or lower(b.name) = any(names)))
$$;

CREATE FUNCTION jobs.jobtrace_jobs_set_search_fields() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.country := jobs.job_country(new.location, new.remote);
  return new;
end;
$$;

CREATE FUNCTION jobs.jobtrace_pipeline_outbound_activity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.direction = 'outbound' then
    update jobs.jobtrace_applications a
    set pipeline_activity_at=greatest(a.pipeline_activity_at,new.received_at)
    from jobs.jobtrace_email_threads t
    where t.id=new.thread_id and t.profile_id=new.profile_id
      and a.id=t.application_id and a.profile_id=new.profile_id and a.status='applied';
  end if;
  return new;
end;
$$;

CREATE FUNCTION jobs.jobtrace_pipeline_status_activity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if tg_op = 'INSERT' then
    new.pipeline_activity_at := coalesce(new.pipeline_activity_at,new.applied_at,new.created_at,now());
  elsif new.status is distinct from old.status and new.status <> 'no_response' then
    new.pipeline_activity_at := now();
  end if;
  return new;
end;
$$;

CREATE FUNCTION jobs.jobtrace_requires_clearance(details text, work_restrictions text[], link_out boolean) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  select 'clearance' = any(coalesce(work_restrictions, '{}'::text[]))
      or jobs.jobtrace_restrictions_unread(details, work_restrictions, link_out)
$$;

CREATE FUNCTION jobs.jobtrace_restrictions_unread(details text, work_restrictions text[], link_out boolean) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
  select coalesce(link_out, false)
     and cardinality(coalesce(work_restrictions, '{}'::text[])) = 0
     and coalesce(details, '') in ('no_sponsorship_clearance', 'clearance_or_citizenship')
$$;

CREATE FUNCTION jobs.jobtrace_track_stage_entered_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if tg_op = 'INSERT' then
    new.stage_entered_at := coalesce(new.stage_entered_at, new.pipeline_activity_at, new.applied_at, new.created_at, now());
  elsif new.status is distinct from old.status then
    new.stage_entered_at := now();
  end if;
  return new;
end;
$$;

CREATE FUNCTION jobs.normalize_apply_url(raw text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $_$
  select rtrim(
    regexp_replace(
      regexp_replace(
        lower(regexp_replace(coalesce(trim(raw), ''), '^https?://(?:www\.)?', '')),
        '#.*$', ''
      ),
      '([?&])(utm_[^=]+|gh_src|lever-source|ref|source|trk|si|fbclid|gclid)=[^&]*',
      '',
      'gi'
    ),
    '/?&'
  );
$_$;

CREATE FUNCTION jobs.to_usd(amount numeric, currency text, country text) RETURNS numeric
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$
  select to_usd.amount * r.usd_per_unit
  from jobs.fx_rates r
  where to_usd.amount is not null
    and r.currency = coalesce(nullif(upper(trim(coalesce(to_usd.currency, ''))), ''), jobs.fx_country_currency(to_usd.country))
$$;

SET LOCAL check_function_bodies = true;



-- === VIEWS ===

CREATE VIEW jobs.jobtrace_board_employers WITH (security_invoker='true') AS
 WITH board_links AS (
         SELECT b.id,
            b.canonical_company_id,
            lower(regexp_replace(b.name, '[^[:alnum:]]+'::text, ''::text, 'g'::text)) AS norm_name,
            ((c.id IS NOT NULL) AND ((NOT b.auto_created) OR ((lower(regexp_replace(b.name, '[^[:alnum:]]+'::text, ''::text, 'g'::text)) = lower(regexp_replace(c.name, '[^[:alnum:]]+'::text, ''::text, 'g'::text))) OR (lower(regexp_replace(b.name, '[^[:alnum:]]+'::text, ''::text, 'g'::text)) = c.normalized_name) OR (lower(regexp_replace(b.name, '[^[:alnum:]]+'::text, ''::text, 'g'::text)) = lower(regexp_replace(c.slug, '[^[:alnum:]]+'::text, ''::text, 'g'::text)))) OR ((b.board_token <> ''::text) AND (lower(b.board_token) = lower(c.slug))) OR (EXISTS ( SELECT 1
                   FROM unnest(c.aliases) alias(alias)
                  WHERE (lower(regexp_replace(alias.alias, '[^[:alnum:]]+'::text, ''::text, 'g'::text)) = lower(regexp_replace(b.name, '[^[:alnum:]]+'::text, ''::text, 'g'::text))))))) AS trusted
           FROM (jobs.jobtrace_companies b
             LEFT JOIN jobs.companies c ON ((c.id = b.canonical_company_id)))
        )
 SELECT id AS board_id,
    canonical_company_id,
        CASE
            WHEN trusted THEN canonical_company_id
            WHEN (canonical_company_id IS NULL) THEN id
            ELSE first_value(id) OVER (PARTITION BY canonical_company_id, trusted, norm_name ORDER BY id)
        END AS employer_id
   FROM board_links l;



-- === TRIGGERS ===

CREATE TRIGGER jobtrace_application_company_discovery AFTER INSERT OR UPDATE OF job_id, job_company, source_url, canonical_url, capture_payload, detection_payload ON jobs.jobtrace_applications FOR EACH ROW EXECUTE FUNCTION jobs.enqueue_application_company_discovery();

CREATE TRIGGER jobtrace_jobs_set_search_fields BEFORE INSERT OR UPDATE OF location, remote ON jobs.jobtrace_jobs FOR EACH ROW EXECUTE FUNCTION jobs.jobtrace_jobs_set_search_fields();

CREATE TRIGGER jobtrace_pipeline_outbound_activity AFTER INSERT ON jobs.jobtrace_email_messages FOR EACH ROW EXECUTE FUNCTION jobs.jobtrace_pipeline_outbound_activity();

CREATE TRIGGER jobtrace_pipeline_status_activity BEFORE INSERT OR UPDATE OF status ON jobs.jobtrace_applications FOR EACH ROW EXECUTE FUNCTION jobs.jobtrace_pipeline_status_activity();

CREATE TRIGGER jobtrace_salary_history_capture AFTER INSERT OR UPDATE OF company_id, external_id, title, role, location, remote, work_mode, employment_type, seniority, posted_at, status, hidden, comp_min, comp_max, comp_currency, comp_unit, comp_source, salary_min, salary_max, salary_currency ON jobs.jobtrace_jobs FOR EACH ROW EXECUTE FUNCTION jobs.capture_jobtrace_salary_history();

CREATE TRIGGER jobtrace_salary_history_delete BEFORE DELETE ON jobs.jobtrace_jobs FOR EACH ROW EXECUTE FUNCTION jobs.capture_jobtrace_salary_history();

CREATE TRIGGER jobtrace_track_stage_entered_at BEFORE INSERT OR UPDATE OF status ON jobs.jobtrace_applications FOR EACH ROW EXECUTE FUNCTION jobs.jobtrace_track_stage_entered_at();

CREATE TRIGGER resumes_retained_storage_limit BEFORE INSERT OR UPDATE OF file_bytes ON jobs.resumes FOR EACH ROW EXECUTE FUNCTION jobs.enforce_resume_retained_storage();

CREATE TRIGGER resumes_source_limit BEFORE INSERT OR UPDATE OF deleted_at ON jobs.resumes FOR EACH ROW EXECUTE FUNCTION jobs.enforce_resume_source_limit();

CREATE TRIGGER resumes_source_size_limit BEFORE INSERT OR UPDATE OF file_bytes ON jobs.resumes FOR EACH ROW EXECUTE FUNCTION jobs.enforce_resume_source_size();

