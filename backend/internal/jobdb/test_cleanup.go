package jobdb

import (
	"context"
	"errors"
	"net"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// TestPoolConfig checks the migration target before opening an integration test connection.
func TestPoolConfig(raw string) (*pgxpool.Config, error) {
	cfg, err := pgxpool.ParseConfig(raw)
	if err != nil {
		return nil, errors.New("invalid test database configuration")
	}
	name := strings.ToLower(cfg.ConnConfig.Database)
	for _, part := range strings.FieldsFunc(name, func(r rune) bool { return r == '_' || r == '-' }) {
		if part == "test" || part == "tests" {
			return cfg, nil
		}
	}
	if name != "linear_learn_audit" && name != "linear_learn_audit_integration" {
		return nil, errors.New("refusing to use non-test database")
	}
	local := func(host string) bool { return host == "localhost" || net.ParseIP(host).IsLoopback() }
	if !local(cfg.ConnConfig.Host) {
		return nil, errors.New("audit database must be local")
	}
	for _, fallback := range cfg.ConnConfig.Fallbacks {
		if !local(fallback.Host) {
			return nil, errors.New("audit database fallback must be local")
		}
	}
	return cfg, nil
}

// CleanProfileJobsData removes test rows created for profileIDs across the jobs schema.
// Because v2 isolates schemas with no cross-schema foreign keys from identity.users,
// integration test cleanups invoke this before deleting identity.users rows.
func CleanProfileJobsData(ctx context.Context, db postgres.DBTX, profileIDs ...string) error {
	uuids := make([]pgtype.UUID, 0, len(profileIDs))
	for _, raw := range profileIDs {
		uid, err := ParseUUID(raw)
		if err != nil || !uid.Valid {
			continue
		}
		uuids = append(uuids, uid)
	}
	if len(uuids) == 0 {
		return nil
	}
	stmts := []string{
		`delete from jobs.employer_applicant_assignments where assignee_profile_id = any($1::uuid[]) or assigned_by_profile_id = any($1::uuid[])`,
		`delete from jobs.employer_applicant_events where actor_profile_id = any($1::uuid[])`,
		`delete from jobs.employer_notifications where profile_id = any($1::uuid[])`,
		`delete from jobs.employer_audit_records where actor_profile_id = any($1::uuid[])`,
		`delete from jobs.employer_company_claims where claimant_profile_id = any($1::uuid[]) or reviewed_by_profile_id = any($1::uuid[])`,
		`delete from jobs.employer_interviews where created_by_profile_id = any($1::uuid[])`,
		`delete from jobs.employer_application_submissions where candidate_profile_id = any($1::uuid[]) or posting_id in (select id from jobs.employer_job_postings where created_by_profile_id = any($1::uuid[])) or organization_id in (select id from jobs.employer_organizations where created_by_profile_id = any($1::uuid[]))`,
		`delete from jobs.notification_email_outbox where profile_id = any($1::uuid[]) or organization_id in (select id from jobs.employer_organizations where created_by_profile_id = any($1::uuid[]))`,
		`delete from jobs.employer_job_postings where created_by_profile_id = any($1::uuid[])`,
		`delete from jobs.employer_memberships where profile_id = any($1::uuid[])`,
		`delete from jobs.employer_organizations where created_by_profile_id = any($1::uuid[])`,
		`delete from jobs.notification_preferences where profile_id = any($1::uuid[])`,
		`delete from jobs.resume_ai_cache where owner_profile_id = any($1::uuid[])`,
		`delete from jobs.resume_snapshots where owner_profile_id = any($1::uuid[])`,
		`delete from jobs.resume_variants where owner_profile_id = any($1::uuid[])`,
		`delete from jobs.resume_upload_usage where owner_profile_id = any($1::uuid[])`,
		`delete from jobs.resumes where owner_profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_ai_apply_run_answers where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_ai_apply_screenshot_objects where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_ai_apply_runs where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_ai_apply_settings where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_ai_apply_starts where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_email_apply_resolution_audit where profile_id = any($1::uuid[]) or actor_profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_email_apply_operations where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_email_messages where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_email_threads where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_email_forward_outbox where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_mail_forward_settings where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_mock_interviews where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_interview_events where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_interview_prep_notes where profile_id = any($1::uuid[])`,
		`delete from jobs.interview_prep_plans where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_answer_requests where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_answers where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_application_events where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_contact_touches where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_rejection_hits where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_rejection_patterns where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_review_decisions where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_offers where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_forwarded_applications where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_applications where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_cover_letters where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_contacts where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_apply_identity_attempts where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_apply_inbox_aliases where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_site_accounts where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_apply_preferences where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_pipeline_policy where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_credit_ledger where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_apply_credits where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_autopilot_runs where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_extension_pairing_codes where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_extension_tokens where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_oauth_codes where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_oauth_tokens where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_telegram_links where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_fit_resume_activity where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_bookmarks where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_mutes where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_job_reports where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_company_watches where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_company_suggestions where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_device_notes where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_notifications where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_saved_searches where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_search_roles where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_work_search_activities where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_usage_events where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_applicant_photos where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_applicant_profile where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_imports where owner_profile_id = any($1::uuid[])`,
		`delete from jobs.private_follow_ups where profile_id = any($1::uuid[])`,
		`delete from jobs.jobtrace_jobs where owner_profile_id = any($1::uuid[])`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(ctx, stmt, uuids); err != nil {
			return err
		}
	}
	return nil
}
