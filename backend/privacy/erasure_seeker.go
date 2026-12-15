package privacy

import "github.com/LinearBits/linear-bits/shared/jobcontract"

// seekerErasureRules is the candidate's own Jobs data: the applicant vault,
// résumés, applications and the machinery that acts for them.
var seekerErasureRules = []jobcontract.ErasureRule{
	// The applicant vault. jobtrace_applicant_profile carries special-category
	// data (gender, veteran_status, disability_status) and resumes carries the
	// CV itself as bytes plus its extracted text.
	{Table: "linear_job.jobtrace_applicant_photos", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_search_roles", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_usage_events", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_oauth_codes", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_oauth_tokens", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_telegram_links", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_ai_apply_run_answers", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_ai_apply_runs", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_ai_apply_starts", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_ai_apply_settings", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_apply_identity_attempts", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_answer_requests", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_rejection_hits", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_rejection_patterns", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_apply_inbox_aliases", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_site_accounts", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_answers", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_applications", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_forwarded_applications", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_pipeline_policy", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_apply_preferences", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_apply_credits", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_cover_letters", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_email_messages", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_email_threads", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_mail_forward_settings", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_mock_interviews", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_notifications", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_review_decisions", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.resume_ai_cache", Column: "owner_profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.resume_snapshots", Column: "owner_profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.resume_variants", Column: "owner_profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.resumes", Column: "owner_profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.resume_upload_usage", Column: "owner_profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{
		Table: "linear_job.jobtrace_credit_ledger", Column: "profile_id", Action: jobcontract.ErasureRetain,
		Reason: "Financial ledger. Credits are bought; the ledger is the record of " +
			"what was charged and is retained under Art. 17(3)(b) alongside the " +
			"billing tables. The spendable balance in jobtrace_apply_credits is " +
			"deleted — it is account state, not a financial record.",
	},
	{
		Table: "linear_job.jobtrace_imports", Column: "owner_profile_id", Action: jobcontract.ErasureDelete, Optional: true,
		Reason: "Their own import job.",
	},
}
