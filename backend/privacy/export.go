package privacy

import "github.com/LinearBits/linear-bits/shared/jobcontract"

var exportQueries = []jobcontract.ExportQuery{
	{
		// file_bytes is deliberately not selected: a base64 CV would dominate the
		// payload, and raw_text is the portable form. The original file stays
		// downloadable from the résumé page for as long as the account exists.
		// A deleted résumé is still held (restorable for 30 days, migration
		// 442), so it is exported too, its deleted_at saying so.
		Key: "resumes", Table: "linear_job.resumes", Optional: true,
		SQL: `select id::text, title, original_filename, content_type, raw_text, mapping,
                     share_enabled, share_views, created_at, updated_at, deleted_at
                from linear_job.resumes where owner_profile_id = $1
                order by created_at desc`,
	},
	{
		// Tailored copies the person or AI wrote for a target role or job.
		Key: "resume_variants", Table: "linear_job.resume_variants", Optional: true,
		SQL: `select resume_id::text, label, focus, target_role, mode, job_id::text, job_title,
                     job_company, mapping, created_at
                from linear_job.resume_variants where owner_profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "resume_snapshots", Table: "linear_job.resume_snapshots", Optional: true,
		SQL: `select resume_id::text, title, label, kind, note, mapping, created_at
                from linear_job.resume_snapshots where owner_profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "applicant_profile", Table: "linear_job.jobtrace_applicant_profile", Optional: true,
		SQL: `select full_name, email, phone, location, address, linkedin_url,
                     github_url, portfolio_url, work_authorized, needs_sponsorship,
                     willing_to_relocate, salary_expectation, gender, veteran_status,
                     disability_status, nationality, race_ethnicity, sexual_orientation,
                     transgender, employment_status,
                     start_mode, start_date, date_of_birth, address_line2, city, region,
                     postal_code, country, authorized_countries, security_clearance,
                     drivers_license, comp_currency, current_salary, expected_bonus,
                     wants_equity, gpa, gpa_scale, extra, apply_inbox_enabled, apply_inbox_local_part,
                     apply_inbox_address, created_at, updated_at
                from linear_job.jobtrace_applicant_profile where profile_id = $1`,
	},
	{
		Key: "job_apply_preferences", Table: "linear_job.jobtrace_apply_preferences", Optional: true,
		SQL: `select titles, locations, remote_pref, match_floor, daily_cap, sources, excluded_companies,
                     autopilot_enabled, experience_levels, job_types, industries, location_prefs,
                     radius_km, min_salary, salary_currency, updated_at
                from linear_job.jobtrace_apply_preferences where profile_id = $1`,
	},
	{
		// Private catalog rows the person clipped with the extension. The
		// description is the posting's own text, kept so the clip is useful.
		Key: "clipped_jobs", Table: "linear_job.jobtrace_jobs", Optional: true,
		SQL: `select title, location, remote, department, apply_url, description, status,
                     posted_at, first_seen_at, last_seen_at
                from linear_job.jobtrace_jobs where owner_profile_id = $1
                order by first_seen_at desc`,
	},
	{
		Key: "job_search_roles", Table: "linear_job.jobtrace_search_roles", Optional: true,
		SQL: `select name, is_default, paused, targeting, created_at, updated_at
                from linear_job.jobtrace_search_roles where profile_id = $1 order by position, created_at`,
	},
	{
		// Token hashes stay out; the grant itself is what the person owns.
		Key: "job_connected_apps", Table: "linear_job.jobtrace_oauth_tokens", Optional: true,
		SQL: `select client_id, scope, created_at, last_used_at, revoked_at
                from linear_job.jobtrace_oauth_tokens where profile_id = $1 order by created_at`,
	},
	{
		Key: "job_telegram_link", Table: "linear_job.jobtrace_telegram_links", Optional: true,
		SQL: `select chat_id is not null as linked, linked_at, daily_summary, summary_hour, last_summary_on
                from linear_job.jobtrace_telegram_links where profile_id = $1`,
	},
	{
		// The image itself is not inlined, as with résumé files; it stays
		// viewable and replaceable on the applicant profile.
		Key: "applicant_photo", Table: "linear_job.jobtrace_applicant_photos", Optional: true,
		SQL: `select content_type, octet_length(bytes) as size_bytes, updated_at
                from linear_job.jobtrace_applicant_photos where profile_id = $1`,
	},
	{
		Key: "job_answers", Table: "linear_job.jobtrace_answers", Optional: true,
		SQL: `select id, category, question, answer, is_default, created_at, updated_at
                from linear_job.jobtrace_answers where profile_id = $1 order by created_at, id`,
	},
	{
		Key: "job_extension_connections", Table: "linear_job.jobtrace_extension_tokens", Optional: true,
		SQL: `select id, name, scopes, client_version, client_build, last_used_at, expires_at, revoked_at, rotated_at, created_at
                from linear_job.jobtrace_extension_tokens where profile_id = $1 order by created_at, id`,
	},
	{
		Key: "job_email_threads", Table: "linear_job.jobtrace_email_threads", Optional: true,
		SQL: `select id, application_id, job_id, subject, counterpart, last_message_at, created_at,
                       archived_at, deleted_at, user_label, starred_at, snoozed_until
                from linear_job.jobtrace_email_threads where profile_id = $1 order by created_at, id`,
	},
	{
		Key: "job_email_messages", Table: "linear_job.jobtrace_email_messages", Optional: true,
		SQL: `select id, thread_id, direction, from_address, to_addresses, subject, body_text, body_html,
                       received_at, label, read_at, sender_verified
                from linear_job.jobtrace_email_messages where profile_id = $1 order by received_at, id`,
	},
	{
		Key: "job_applications", Table: "linear_job.jobtrace_applications", Optional: true,
		SQL: `select id, job_id, job_title, job_company, status, notes, apply_method, follow_up_draft,
                     answers_snapshot, source_url, canonical_url, ats_provider, ats_tenant, external_job_id,
                     employment_type, contract_type, work_mode, comp_min, comp_max, comp_currency, comp_unit,
                     priority, lead_source, tags, next_follow_up_at, next_action, snoozed_until,
                     pipeline_activity_at, accepted_at, stage_entered_at, applied_at, in_progress_started_at,
                     in_progress_reminded_at, in_progress_reminder_count, created_at, updated_at
                from linear_job.jobtrace_applications where profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "job_pipeline_policy", Table: "linear_job.jobtrace_pipeline_policy", Optional: true,
		SQL: `select auto_close, no_response_days, updated_at
                from linear_job.jobtrace_pipeline_policy where profile_id = $1`,
	},
	{
		Key: "job_ai_apply_settings", Table: "linear_job.jobtrace_ai_apply_settings", Optional: true,
		SQL: `select enabled, mode, accept_required_consents, site_username, site_password_set_at,
                     auto_threshold, review_queue_cap, auto_tailor, daily_limit, reapply_cooldown_days,
                     review_before_submit, consent_at, consent_version, consent_actor, created_at, updated_at
                from linear_job.jobtrace_ai_apply_settings where profile_id = $1`,
	},
	{
		Key: "job_ai_apply_run_answers", Table: "linear_job.jobtrace_ai_apply_run_answers", Optional: true,
		SQL: `select label, field_type, answer, source, review, corrected_answer, created_at, updated_at
                from linear_job.jobtrace_ai_apply_run_answers where profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "job_mail_forwarding", Table: "linear_job.jobtrace_mail_forward_settings", Optional: true,
		SQL: `select forward_all, labels, signature, updated_at
                from linear_job.jobtrace_mail_forward_settings where profile_id = $1`,
	},
	{
		Key: "job_mock_interviews", Table: "linear_job.jobtrace_mock_interviews", Optional: true,
		SQL: `select id, title, company, job_description, source, status, score, summary,
                     created_at, completed_at
                from linear_job.jobtrace_mock_interviews where profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "job_mock_interview_turns", Table: "linear_job.jobtrace_mock_interview_turns", Optional: true,
		SQL: `select interview_id, position, category, question, answer, feedback, score, answered_at
                from linear_job.jobtrace_mock_interview_turns
                where interview_id in (
                  select id from linear_job.jobtrace_mock_interviews where profile_id = $1)
                order by interview_id, position`,
	},
	{
		Key: "job_rejection_patterns", Table: "linear_job.jobtrace_rejection_patterns", Optional: true,
		SQL: `select kind, label, source, muted, created_at, updated_at
                from linear_job.jobtrace_rejection_patterns where profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "job_apply_inbox_aliases", Table: "linear_job.jobtrace_apply_inbox_aliases", Optional: true,
		SQL: `select local_part, address, created_at from linear_job.jobtrace_apply_inbox_aliases where profile_id=$1 order by created_at`,
	},
	{
		Key: "job_site_accounts", Table: "linear_job.jobtrace_site_accounts", Optional: true,
		SQL: `select site_key, site_label, login_url, username, login_email, status, created_by,
                     last_used_at, created_at, updated_at
                from linear_job.jobtrace_site_accounts where profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "cover_letters", Table: "linear_job.jobtrace_cover_letters", Optional: true,
		SQL: `select title, job_title, job_company, body, tone, created_at, updated_at
                from linear_job.jobtrace_cover_letters where profile_id = $1
                order by created_at desc`,
	},
	{
		Key: "job_saved_searches", Table: "linear_job.jobtrace_saved_searches", Optional: true,
		SQL: `select name, filter, cadence, channels, active, created_at, updated_at
                from linear_job.jobtrace_saved_searches where profile_id = $1 order by updated_at desc`,
	},
	{
		Key: "job_contacts", Table: "linear_job.jobtrace_contacts", Optional: true,
		SQL: `select full_name, role, email, company_name, linkedin_url, relationship, source, notes,
                     lead_status, next_follow_up_at, tags, created_at, updated_at
                from linear_job.jobtrace_contacts where profile_id = $1 order by updated_at desc`,
	},
	{
		Key: "job_contact_touches", Table: "linear_job.jobtrace_contact_touches", Optional: true,
		SQL: `select channel, direction, summary, occurred_at, follow_up_at
                from linear_job.jobtrace_contact_touches where profile_id = $1 order by occurred_at desc`,
	},
	{
		Key: "job_interview_events", Table: "linear_job.jobtrace_interview_events", Optional: true,
		SQL: `select title, counterpart, summary, status, starts_at, ends_at, timezone, location,
                     created_at, updated_at
                from linear_job.jobtrace_interview_events where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_bookmarks", Table: "linear_job.jobtrace_bookmarks", Optional: true,
		SQL: `select job_id::text, collection, note, priority, created_at, updated_at
                from linear_job.jobtrace_bookmarks where profile_id = $1 order by updated_at desc`,
	},
	{
		Key: "job_mutes", Table: "linear_job.jobtrace_mutes", Optional: true,
		SQL: `select kind, target_id::text, target_value, reason, created_at
                from linear_job.jobtrace_mutes where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_reports", Table: "linear_job.jobtrace_job_reports", Optional: true,
		SQL: `select job_id::text, reason, details, created_at
                from linear_job.jobtrace_job_reports where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_application_events", Table: "linear_job.jobtrace_application_events", Optional: true,
		SQL: `select application_id::text, kind, from_status, to_status, note, due_at, completed_at, created_at
                from linear_job.jobtrace_application_events where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_offers", Table: "linear_job.jobtrace_offers", Optional: true,
		SQL: `select application_id::text, company_name, role_title, currency, base_salary, annual_bonus_pct,
                     sign_on_bonus, equity_total, equity_vest_years, benefits_annual, pto_days, remote, location,
                     status, notes, expires_at, created_at, updated_at
                from linear_job.jobtrace_offers where profile_id = $1 order by updated_at desc`,
	},
	{
		Key: "job_interview_prep_notes", Table: "linear_job.jobtrace_interview_prep_notes", Optional: true,
		SQL: `select application_id::text, round_name, round_type, scheduled_at, interviewers,
                     questions_asked, notes, rating, outcome, created_at, updated_at
                from linear_job.jobtrace_interview_prep_notes where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_device_notes", Table: "linear_job.jobtrace_device_notes", Optional: true,
		SQL: `select kind, subject, body, created_at, updated_at
                from linear_job.jobtrace_device_notes where profile_id = $1 order by kind, updated_at desc`,
	},
	{
		Key: "job_company_watches", Table: "linear_job.jobtrace_company_watches", Optional: true,
		SQL: `select company_id::text, role_categories, remote_only, keyword, active, last_notified_at, created_at
                from linear_job.jobtrace_company_watches where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_company_suggestions", Table: "linear_job.jobtrace_company_suggestions", Optional: true,
		SQL: `select company_name, careers_url, detected_provider, detected_token, status, notes, created_at, reviewed_at
                from linear_job.jobtrace_company_suggestions where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_interview_prep_plans", Table: "linear_job.interview_prep_plans", Optional: true,
		SQL: `select title, target_skills, created_at, updated_at
                from linear_job.interview_prep_plans where profile_id = $1 order by created_at desc`,
	},
	{
		Key: "job_work_search_activities", Table: "linear_job.jobtrace_work_search_activities", Optional: true,
		SQL: `select activity_date, category, organization, role_or_topic, contact_person, method,
                     result, notes, created_at, updated_at
                from linear_job.jobtrace_work_search_activities where profile_id = $1
                order by activity_date desc, created_at desc`,
	},
}

// exportExempt lists the tables the erasure rules delete but exportQueries
// does not read, each with the reason.
var exportExempt = map[string]string{
	"linear_job.private_follow_ups": "Encrypted private tracker. Only the designated verified administrator can open or download it through the private workspace.",

	"linear_job.jobtrace_forwarded_applications": "Derived deduplication fingerprints for forwarded applications; the applications themselves are exported.",

	"linear_job.jobtrace_apply_identity_attempts": "Scheduler retry timestamp for provisioning the apply identity.",

	// Derived or duplicated: exporting them would repeat what another key holds.
	"linear_job.jobtrace_apply_credits":    "Spendable balance, shown on the account page and derived from the credit ledger.",
	"linear_job.resume_upload_usage":       "Daily byte and attempt counters enforcing upload limits; no document content.",
	"linear_job.jobtrace_usage_events":     "A count of metered actions kept to enforce daily limits; no content.",
	"linear_job.jobtrace_ai_apply_starts":  "AI Apply start times kept to pace applications per day and per employer; no content.",
	"linear_job.jobtrace_oauth_codes":      "Single-use sign-in codes that expire in ten minutes; the grants they become are exported.",
	"linear_job.jobtrace_review_decisions": "Per-application review state, carried by job_applications.",
	"linear_job.jobtrace_notifications":    "Delivered notifications, not authored content.",
	"linear_job.jobtrace_imports":          "Import job rows; the imported applications are exported.",

	// Jobs machinery rather than authored content.
	"linear_job.jobtrace_autopilot_runs":              "Auto-apply run log; the applications it produced are exported.",
	"linear_job.jobtrace_ai_apply_runs":               "AI Apply execution log; submitted applications are exported under job_applications.",
	"linear_job.jobtrace_answer_requests":             "Questions employer forms asked that AI Apply could not answer; the answers the candidate gave are exported.",
	"linear_job.jobtrace_rejection_hits":              "Links a declined job to the rejection pattern it taught; the patterns are exported as job_rejection_patterns.",
	"linear_job.resume_ai_cache":                      "Cached AI output for a résumé exported under resumes; regenerable and expires after 14 days.",
	"linear_job.jobtrace_email_apply_operations":      "Delivery state of apply-by-email sends; the applications are exported.",
	"linear_job.jobtrace_email_forward_outbox":        "Delivery queue for forwarded mail already received.",
	"linear_job.jobtrace_extension_pairing_codes":     "Hashes of short-lived codes that pair the browser extension; a credential, not content.",
	"linear_job.jobtrace_ai_apply_screenshot_objects": "Storage keys of AI Apply screenshots, kept to purge them; the runs' applications are exported.",
	"linear_job.jobtrace_fit_resume_activity":         "When a résumé was last used, to schedule fit scoring; the résumé is exported.",
	"linear_job.notification_email_outbox":            "Delivery log for mail already received.",
	"linear_job.notification_preferences":             "Settings, carried by the settings block.",
	"linear_job.employer_notifications":               "Delivered notifications, not authored content.",
	"linear_job.employer_memberships":                 "Membership of an employer organisation that is not this person's record.",
	"linear_job.employer_company_claims":              "A claim against an employer organisation, adjudicated by an operator.",
	"linear_job.employer_applicant_assignments":       "Employer pipeline routing; the employer's record.",
}
