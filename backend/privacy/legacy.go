package privacy

import "github.com/LinearBits/linear-bits/shared/jobcontract"

// legacyArchive serves account requests against the archived standalone Jobs
// database. Its schema is frozen, so these name only the tables and columns
// it was archived with, not the live schema the erasure rules follow.
var legacyArchive = jobcontract.LegacyArchivePlan{
	SchemaProbe: "linear_job.resumes",
	ExportQueries: []jobcontract.ExportQuery{
		{Key: "resumes", Table: "linear_job.resumes", SQL: `select title, original_filename, content_type, raw_text, created_at, updated_at
                from linear_job.resumes where owner_profile_id = $1
                order by created_at desc`},
		{Key: "applicant_profile", Table: "linear_job.jobtrace_applicant_profile", SQL: `select full_name, email, phone, location, address, linkedin_url,
                     github_url, portfolio_url, work_authorized, needs_sponsorship,
                     willing_to_relocate, salary_expectation,
                     gender, veteran_status, disability_status, updated_at
                from linear_job.jobtrace_applicant_profile where profile_id = $1`},
		{Key: "job_applications", Table: "linear_job.jobtrace_applications", SQL: `select job_title, job_company, status, notes, apply_method,
                     applied_at, created_at, updated_at
                from linear_job.jobtrace_applications where profile_id = $1
                order by created_at desc`},
		{Key: "cover_letters", Table: "linear_job.jobtrace_cover_letters", SQL: `select title, job_title, job_company, body, tone, created_at, updated_at
                from linear_job.jobtrace_cover_letters where profile_id = $1
                order by created_at desc`},
		{Key: "saved_searches", Table: "linear_job.jobtrace_saved_searches", SQL: `select query, created_at, updated_at
                from linear_job.jobtrace_saved_searches where profile_id = $1
                order by updated_at desc`},
		{Key: "contacts", Table: "linear_job.jobtrace_contacts", SQL: `select name, email, company, created_at, updated_at
                from linear_job.jobtrace_contacts where profile_id = $1
                order by updated_at desc`},
	},
	ErasureStatements: []string{
		`delete from linear_job.jobtrace_answers where profile_id = $1`,
		`delete from linear_job.jobtrace_applications where profile_id = $1`,
		`delete from linear_job.jobtrace_apply_preferences where profile_id = $1`,
		`delete from linear_job.jobtrace_apply_credits where profile_id = $1`,
		`delete from linear_job.jobtrace_cover_letters where profile_id = $1`,
		`delete from linear_job.jobtrace_email_messages where profile_id = $1`,
		`delete from linear_job.jobtrace_email_threads where profile_id = $1`,
		`delete from linear_job.jobtrace_notifications where profile_id = $1`,
		`delete from linear_job.jobtrace_review_decisions where profile_id = $1`,
		`delete from linear_job.resume_variants where owner_profile_id = $1`,
		`delete from linear_job.resumes where owner_profile_id = $1`,
		`delete from linear_job.jobtrace_imports where owner_profile_id = $1`,
		`delete from linear_job.jobtrace_saved_searches where profile_id = $1`,
		`delete from linear_job.jobtrace_contacts where profile_id = $1`,
		`delete from linear_job.jobtrace_contact_touches where profile_id = $1`,
		`delete from linear_job.jobtrace_autopilot_runs where profile_id = $1`,
		`delete from linear_job.jobtrace_email_apply_operations where profile_id = $1`,
		`delete from linear_job.jobtrace_email_forward_outbox where profile_id = $1`,
		`delete from linear_job.jobtrace_extension_tokens where profile_id = $1`,
		`delete from linear_job.jobtrace_interview_events where profile_id = $1`,
		`delete from linear_job.interview_prep_plans where profile_id = $1`,
		`delete from linear_job.notification_email_outbox where profile_id = $1`,
		`delete from linear_job.notification_preferences where profile_id = $1`,
		`update linear_job.jobtrace_applicant_profile
	   set full_name = null, email = null, phone = null, location = null, address = null,
	       linkedin_url = null, github_url = null, portfolio_url = null,
	       gender = null, veteran_status = null, disability_status = null,
	       work_authorized = null, needs_sponsorship = null, willing_to_relocate = null,
	       salary_expectation = '',
	       updated_at = now()
	 where profile_id = $1`,
	},
}
