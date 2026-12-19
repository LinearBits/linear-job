package jobmail

import "github.com/LinearBits/linear-bits/shared/mail"

// The host's admin console lists what the product sends; Jobs describes its
// own messages here so a build without Jobs lists none of them.
func init() {
	mail.RegisterMessages(messages()...)
}

func messages() []mail.MessageSpec {
	var out []mail.MessageSpec
	origin := mail.SampleOrigin
	plain := func(id, name, subject, source, trigger, body, hero, label string) {
		out = append(out, mail.PlainTextMessage(id, name, subject, source, trigger, body, hero, label, mail.CategoryJobs, "customer"))
	}
	for _, item := range []struct{ id, name, event, workspace, title, body, source string }{
		{"jobs_candidate_reply", "Employer message", "reply", "candidate", "Your software engineer application", "The hiring team has sent a message about your application. Open your inbox to read and reply.", "linear-job/backend/employer/communications_repository.go"},
		{"jobs_candidate_stage", "Candidate stage update", "stage_change", "candidate", "Software engineer application updated", "Your application stage changed. Review the latest status and any next steps.", "linear-job/backend/employer/applicants_repository.go"},
		{"jobs_candidate_interview", "Candidate interview scheduled", "interview", "candidate", "Your interview is scheduled", "Role: Software engineer\nWhen: 24 November 2026, 15:00 UTC\n\nReview the meeting details and prepare questions for the interviewer.", "linear-job/backend/employer/applicants_repository.go"},
		{"jobs_candidate_interview_updated", "Candidate interview update", "interview", "candidate", "Your interview details changed", "An interview was updated or canceled. Open the interview record for its current time and status.", "linear-job/backend/employer/applicants_repository.go"},
		{"jobs_interview_reply_reminder", "Interview reply reminder", "interview", "candidate", "An interview invitation needs your reply", "Review the invitation in your career inbox and confirm your availability.", "linear-job/backend/jobs/interview_reminders.go"},
		{"jobs_match_digest", "Saved-search match notification", "job_match", "candidate", "New roles match your saved search", "New roles are available in your saved search. Review each job's requirements and tailor your application to the role.", "linear-job/backend/jobs/saved_search_dispatch.go"},
		{"jobs_employer_application", "New application for employer", "new_application", "employer", "New application: Software engineer", "Ada Lovelace applied for Software engineer.", "linear-job/backend/employer/applicants_repository.go"},
		{"jobs_employer_reply", "Candidate reply for employer", "candidate_reply", "employer", "Candidate reply: Software engineer", "A candidate replied about Software engineer. Review the conversation in Hiring Studio.", "linear-job/backend/employer/communications_repository.go"},
		{"jobs_employer_stage", "Hiring-team stage update", "stage_change", "employer", "Software engineer application updated", "Moved from screening to interview.", "linear-job/backend/employer/applicants_repository.go"},
		{"jobs_employer_interview", "Hiring-team interview scheduled", "interview", "employer", "Interview scheduled: Software engineer", "A candidate interview has been scheduled. Review the time, participants, and meeting details.", "linear-job/backend/employer/applicants_repository.go"},
		{"jobs_employer_interview_updated", "Hiring-team interview update", "interview", "employer", "Interview updated: Software engineer", "A candidate interview has changed. Check the current record before joining or contacting the candidate.", "linear-job/backend/employer/applicants_repository.go"},
	} {
		path := "/jobs/pipeline"
		if item.workspace == "employer" {
			path = "/jobs/employer"
		} else if item.event == "reply" {
			path = "/jobs/pipeline/inbox"
		} else if item.event == "interview" {
			path = "/jobs/pipeline/interviews"
		} else if item.event == "job_match" {
			path = "/jobs/search"
		}
		plain(item.id, item.name, item.title, item.source, "A "+item.event+" event is queued for the "+item.workspace+" workspace and email preferences allow delivery.", item.body+"\n\n--\nOpen in LinearBits: "+origin+path+"\nEmail preferences: "+origin+"/profile#notifications", NotificationHero(item.event), "Career update")
	}
	plain("jobs_inbound_forward", "Career inbox personal copy", "[LinearBits Jobs] Interview invitation", "linear-job/backend/mailinbound/forwarder.go", "An inbound employer email is stored and its personal-inbox forward becomes due.",
		"A response arrived at your LinearBits Jobs careers address.\n\nFrom: recruiter@example.com\nSubject: Interview invitation\n\nWe would like to arrange an interview. Please reply with your availability.\n\n--\nRead the saved thread: https://linearbits.com/jobs/pipeline/inbox?thread=sample\nCareer-address settings: https://linearbits.com/jobs/apply/profile", mail.HeroJobs, "Career inbox")
	plain("jobs_ai_apply_needs_you", "AI Apply needs you digest", "AI Apply needs you on 2 applications", "linear-job/backend/jobs/ai_apply_needs_you.go", "AI Apply runs stopped to wait on the candidate; at most one digest per 30 minutes per account.",
		"AI Apply stopped and is waiting for you on:\n- Software engineer at Northwind: answers it wrote need your approval before it submits\n- Platform engineer at Contoso: the site asked for a CAPTCHA\n\nOpen AI Apply in Linear Jobs to finish them.\n\n--\nOpen in LinearBits: "+origin+"/jobs/apply/ai\nEmail preferences: "+origin+"/profile#notifications", mail.HeroJobs, "AI Apply")
	plain("jobs_in_progress_reminder", "Incomplete applications digest", "Finish 2 in-progress applications in Linear Jobs", "linear-job/backend/jobs/in_progress_reminders.go", "Daily digest for applications left in progress for 24+ hours (at most once every 2 days per job, up to 3 reminders).",
		"You started these applications and haven't marked them applied yet:\n- Staff Backend Engineer at Northwind (in progress for 2 days)\n- Platform Engineer at Contoso (in progress for 1 day)\n\nOpen Linear Jobs to finish applying or update their status.\n\n--\nOpen in LinearBits: "+origin+"/jobs/pipeline?status=in_progress\nEmail preferences: "+origin+"/profile#notifications", mail.HeroJobs, "Pipeline")
	plain("jobs_manual_forward", "Forward to account email", "Fwd: Interview invitation", "linear-job/backend/jobs/mail_actions.go", "The candidate explicitly forwards a saved inbox message to their account email.", "Forwarded message\nFrom: recruiter@example.com\nSubject: Interview invitation\n\nPlease share your availability.", "", "")
	for _, letter := range []struct{ id, name, source, body string }{
		{"jobs_application_letter", "Application email", "linear-job/backend/jobs/email_apply_delivery.go", "Hello hiring team,\n\nPlease consider my application for Software engineer. My résumé is attached.\n\nThank you,\nAda Lovelace\nada.lovelace.a1b2c3d4@careers.linearbits.com"},
		{"jobs_candidate_compose", "Candidate new message", "linear-job/backend/jobs/apply_mail.go", "Hello,\n\nI am following up on my software engineer application. Please let me know if you need any further information.\n\nThank you,\nAda Lovelace"},
		{"jobs_candidate_letter_reply", "Candidate email reply", "linear-job/backend/jobs/apply_mail.go", "Hello,\n\nThank you for the invitation. Tuesday at 15:00 UTC works for me.\n\nBest,\nAda Lovelace"},
		{"jobs_candidate_follow_up", "Candidate follow-up email", "linear-job/backend/jobs/follow_up_actions.go", "Hello,\n\nI wanted to follow up on my software engineer application. I am still very interested in the role and happy to share anything else you need.\n\nThank you,\nAda Lovelace"},
		{"jobs_candidate_withdrawal", "Candidate withdrawal email", "linear-job/backend/jobs/apply_mail_withdraw.go", "Hello,\n\nThank you for considering me for the Software engineer role at Northwind. I would like to withdraw my application, as I am no longer pursuing this opportunity.\n\nI appreciate your time and wish you the best with your search.\n\nBest regards,\nAda Lovelace"},
	} {
		out = append(out, mail.MessageSpec{ID: letter.id, Name: letter.name, Subject: letter.name, SourcePath: letter.source, Category: mail.CategoryJobs, Audience: "customer", TemplateID: mail.TemplateCandidateLetter, Trigger: "The candidate authorizes an application or correspondence send.", Notes: "Sent from the candidate's careers address. Plain letter without platform marketing. Application sends preserve attachments and durable idempotency; replies preserve threading headers."}.WithSample(mail.CandidateLetterData{Body: letter.body}))
	}
	out = append(out, mail.MessageSpec{
		ID:         "saved_search_digest",
		Name:       "Saved search digest",
		Category:   mail.CategoryJobs,
		TemplateID: mail.TemplateSavedSearchDigest,
		Audience:   "customer",
		Trigger:    "The saved-search alert cadence fires with at least one new match.",
		Subject:    "<n> new matches for \"<search>\"",
		SourcePath: "linear-job/backend/jobs/alerts.go",
		Notes:      "One mail per search per cadence — never one per job. Matches beyond the daily cap are counted in Withheld; the email sends the customer to Linear Job for current results instead of promising a later delivery. Used by the direct alert fallback; the durable saved-search worker uses the Jobs match notification.",
	}.WithSample(mail.SavedSearchDigestData{
		UserName:   "Ada",
		SearchName: "Backend · Remote EU",
		Jobs: []mail.SavedSearchDigestItem{
			{Title: "Senior Backend Engineer", Company: "Northwind", Location: "Remote (EU)", Score: "88%", PostedAt: "2 hours ago", ActionURL: "https://linearbits.com/jobs/sample-1"},
			{Title: "Platform Engineer", Company: "Contoso", Location: "Berlin · Hybrid", Score: "74%", PostedAt: "yesterday", ActionURL: "https://linearbits.com/jobs/sample-2"},
		},
		Withheld:       3,
		ActionURL:      "https://linearbits.com/jobs",
		UnsubscribeURL: "https://linearbits.com/jobs/alerts/unsubscribe?search=sample",
	}))
	out = append(out, mail.MessageSpec{
		ID:         "jobs_team_invitation",
		Name:       "Hiring team invitation",
		Category:   mail.CategoryJobs,
		TemplateID: mail.TemplateNotification,
		Audience:   "customer",
		Trigger:    "An owner or admin invites a work email to their company's hiring team in Hiring Studio (POST /api/employer/organizations/{orgId}/members), or presses Resend on a pending invitation.",
		Subject:    "<inviter> invited you to <company>’s hiring team; \"You joined <company>’s hiring team\" when the address already has an account",
		SourcePath: "linear-job/backend/employer/invite_email.go",
		Notes:      "Sent straight from the request, not the notification outbox, because the invitee usually has no account. There is no token: signing in or signing up with the invited address joins the team, so the button opens /jobs/employer. Limits: one mail per invitee every 10 minutes and 3 a day, 25 a day per company, 50 a day per inviter; a failed send does not count. Without outbound mail the invitation is saved and the team panel says it was not emailed.",
	}.WithSample(mail.NotificationData{
		Label: "Hiring team",
		Hero:  mail.HeroJobs,
		Title: "Grace Hopper invited you to Northwind’s hiring team",
		Message: "Grace Hopper invited you to join Northwind’s hiring team on LinearBits as a recruiter.\n\n" +
			"As a recruiter you can publish roles, review candidates, schedule interviews and message them.",
		StepsHeading: "How to join",
		Steps: []mail.Step{
			{Title: "Open Hiring Studio", Body: "Use the button below."},
			{Title: "Sign in with ada@northwind.example", Body: "Or create a free LinearBits account with that address. The invitation is tied to it."},
			{Title: "Start hiring", Body: "Northwind is waiting in your workspace. There is no code to enter."},
		},
		ActionURL:  "https://linearbits.com/jobs/employer",
		ActionText: "Join the hiring team",
		Reason:     "You received this because someone at Northwind added this address to their hiring team on LinearBits. If you did not expect it, you can ignore this email.",
	}))
	out = append(out, mail.MessageSpec{
		ID:         "jobs_extension_connected",
		Name:       "Browser connected to Linear Jobs",
		Category:   mail.CategoryJobs,
		TemplateID: mail.TemplateNotification,
		Audience:   "customer",
		Trigger:    "Job Companion is connected to the account: a pairing code is redeemed or a token is created from Linear Jobs settings.",
		Subject:    "A browser was connected to Linear Jobs",
		SourcePath: "linear-job/backend/jobs/extension_tokens_api.go",
		Notes:      "Security notice sent straight from the request in the background, not the notification outbox, so it cannot be turned off. Token rotation does not send it.",
	}.WithSample(mail.NotificationData{
		Label:        "Security",
		Hero:         mail.HeroSecurity,
		Tone:         "warning",
		Title:        "A browser was connected to Linear Jobs",
		Message:      "Job Companion in a browser named \"Chrome on macOS\" was connected to your Linear Jobs account on Tue, Dec 15, 2026 at 10:00 UTC. It can track applications and, if you allowed it, run AI Apply.",
		Highlights:   []string{"Browser: Chrome on macOS", "Connected: Tue, Dec 15, 2026 at 10:00 UTC", "Build: store"},
		ActionURL:    origin + "/jobs/settings#extension",
		ActionText:   "Manage connected browsers",
		CalloutTitle: "Not you?",
		CalloutBody:  "Revoke this browser from Linear Jobs settings and change your password.",
		Reason:       "You get this security notice whenever a browser is connected to your account.",
	}))
	return out
}
