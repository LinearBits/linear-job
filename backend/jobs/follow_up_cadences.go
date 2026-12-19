package jobs

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// FollowUpQueueItem is an actionable follow-up suggestion (for an application
// or a network contact lead) with prefilled outreach copy and sync metadata.
type FollowUpQueueItem struct {
	ID             string     `json:"id,omitempty"`
	TargetType     string     `json:"targetType,omitempty"` // "application" | "contact"
	ApplicationID  string     `json:"applicationId"`
	ContactID      string     `json:"contactId,omitempty"`
	JobTitle       string     `json:"jobTitle"`
	Company        string     `json:"company"`
	Status         string     `json:"status"`
	CadenceKind    string     `json:"cadenceKind"` // "explicit_reminder" | "post_interview_thank_you" | "offer_checkin" | "interview_awaiting_reply" | "contact_follow_up" | "applied_fast_checkin_3d" | "applied_checkin_7d" | "applied_checkin_14d" | "saved_lead_unapplied"
	Priority       int        `json:"priority"`    // 1 (highest) to 3
	DaysWaiting    int        `json:"daysWaiting"`
	Reason         string     `json:"reason"`
	RecipientEmail string     `json:"recipientEmail,omitempty"`
	RecipientName  string     `json:"recipientName,omitempty"`
	LinkedInURL    string     `json:"linkedinUrl,omitempty"`
	ApplyURL       string     `json:"applyUrl,omitempty"`
	EmploymentType string     `json:"employmentType,omitempty"`
	ContractType   string     `json:"contractType,omitempty"`
	LeadPriority   string     `json:"leadPriority,omitempty"`
	LeadSource     string     `json:"leadSource,omitempty"`
	NextAction     string     `json:"nextAction,omitempty"`
	ThreadID       string     `json:"threadId,omitempty"`
	SuggestedSubj  string     `json:"suggestedSubject"`
	SuggestedBody  string     `json:"suggestedBody"`
	DueAt          *time.Time `json:"dueAt,omitempty"`
}

type followUpCandidateRow struct {
	AppID           string
	Title           string
	Company         string
	Status          string
	AppliedAt       *time.Time
	ActivityAt      time.Time
	ThreadID        string
	CounterpartMail string
	ContactID       string
	ContactEmail    string
	ContactName     string
	ContactLinkedIn string
	PastRoundID     string
	PastRoundName   string
	PastRoundAt     *time.Time
	ThankYouSentAt  *time.Time
	LastOutreachAt  *time.Time
	LastCompletedAt *time.Time
	EmploymentType  string
	ContractType    string
	LeadPriority    string
	LeadSource      string
	NextFollowUpAt  *time.Time
	NextAction      string
	SnoozedUntil    *time.Time
	ApplyURL        string
}

type followUpContactRow struct {
	ContactID     string
	FullName      string
	CompanyName   string
	Role          string
	Email         string
	LinkedInURL   string
	Relationship  string
	LeadStatus    string
	DueAt         time.Time
	Summary       string
	ApplicationID string
	AppTitle      string
	AppStatus     string
}

type followUpQueueStore interface {
	ListFollowUpCandidates(ctx context.Context, profileID string) ([]followUpCandidateRow, error)
}

type followUpContactStore interface {
	ListDueFollowUpContactRows(ctx context.Context, profileID string, horizon time.Time) ([]followUpContactRow, error)
}

func (r *Repository) ListFollowUpCandidates(ctx context.Context, profileID string) ([]followUpCandidateRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), 'Role'),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), 'Company'),
  a.status,
  a.applied_at,
  coalesce(a.pipeline_activity_at, a.applied_at, a.updated_at, a.created_at),
  coalesce(lt.id::text, ''),
  coalesce(lt.counterpart, ''),
  coalesce(pc.id::text, ''),
  coalesce(pc.email, ''),
  coalesce(pc.full_name, ''),
  coalesce(pc.linkedin_url, ''),
  coalesce(lp.id::text, ''),
  coalesce(lp.round_name, ''),
  lp.past_round_at,
  le.last_outreach_at, le.last_completed_at,
  coalesce(nullif(a.employment_type, ''), coalesce(j.employment_type, '')),
  coalesce(nullif(a.contract_type, ''), coalesce(j.contract_type, '')),
  coalesce(a.priority, 'medium'),
  coalesce(a.lead_source, ''),
  least(a.next_follow_up_at, le.next_reminder_due_at),
  coalesce(nullif(a.next_action, ''), coalesce(le.next_reminder_note, '')),
  a.snoozed_until,
  coalesce(nullif(j.apply_url, ''), nullif(a.capture_payload->>'applyUrl', ''), nullif(a.canonical_url, ''), a.source_url, '')
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
left join lateral (
  select t.id, t.counterpart
  from linear_job.jobtrace_email_threads t
  where t.application_id = a.id and t.profile_id = a.profile_id and t.deleted_at is null
  order by t.last_message_at desc
  limit 1
) lt on true
left join lateral (
  select ct.id, ct.email, ct.full_name, ct.linkedin_url from linear_job.jobtrace_application_contacts ac
  join linear_job.jobtrace_contacts ct on ct.id = ac.contact_id
  where ac.application_id = a.id and ct.profile_id = a.profile_id
  order by (ct.email <> '') desc, ct.updated_at desc, ct.id
  limit 1
) pc on true
left join lateral (
  select p.id, p.round_name, coalesce(p.scheduled_at, p.updated_at) as past_round_at
  from linear_job.jobtrace_interview_prep_notes p
  where p.application_id = a.id and p.profile_id = a.profile_id
    and p.thank_you_sent_at is null
    and (p.outcome in ('passed', 'mixed') or (p.scheduled_at is not null and p.scheduled_at < now()))
  order by coalesce(p.scheduled_at, p.updated_at) desc
  limit 1
) lp on true
left join lateral (
  select
    max(e.completed_at) filter (where e.kind in ('note','reminder')) as last_completed_at,
    max(e.created_at) filter (where e.kind = 'outreach') as last_outreach_at,
    min(e.due_at) filter (where e.kind = 'reminder' and e.completed_at is null and e.due_at is not null) as next_reminder_due_at,
    (array_agg(e.note order by e.due_at asc) filter (where e.kind = 'reminder' and e.completed_at is null and e.due_at is not null))[1] as next_reminder_note
  from linear_job.jobtrace_application_events e
  where e.application_id = a.id and e.profile_id = a.profile_id
    and (e.kind in ('outreach', 'reminder') or (e.kind = 'note' and e.completed_at is not null))
) le on true
where a.profile_id = $1
  and a.status in ('saved', 'in_progress', 'applied', 'interviewing', 'offer')
  and (a.snoozed_until is null or a.snoozed_until <= now())
order by
  (least(a.next_follow_up_at, le.next_reminder_due_at) <= now() + interval '24 hours') desc nulls last,
  (a.status in ('offer', 'interviewing', 'in_progress')) desc,
  (a.priority = 'high') desc,
  coalesce(a.pipeline_activity_at, a.applied_at, a.updated_at) asc
limit 200`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]followUpCandidateRow, 0, 32)
	for rows.Next() {
		var row followUpCandidateRow
		var appliedAt, pastRoundAt, lastOutreachAt, lastCompletedAt, nextFollowUpAt, snoozedUntil pgtype.Timestamptz
		if err := rows.Scan(
			&row.AppID, &row.Title, &row.Company, &row.Status,
			&appliedAt, &row.ActivityAt,
			&row.ThreadID, &row.CounterpartMail,
			&row.ContactID, &row.ContactEmail, &row.ContactName, &row.ContactLinkedIn,
			&row.PastRoundID, &row.PastRoundName, &pastRoundAt,
			&lastOutreachAt, &lastCompletedAt,
			&row.EmploymentType, &row.ContractType, &row.LeadPriority, &row.LeadSource,
			&nextFollowUpAt, &row.NextAction, &snoozedUntil, &row.ApplyURL,
		); err != nil {
			return nil, err
		}
		row.AppliedAt = pgTimestamptzPtr(appliedAt)
		row.PastRoundAt = pgTimestamptzPtr(pastRoundAt)
		row.LastOutreachAt = pgTimestamptzPtr(lastOutreachAt)
		row.LastCompletedAt = pgTimestamptzPtr(lastCompletedAt)
		row.NextFollowUpAt = pgTimestamptzPtr(nextFollowUpAt)
		row.SnoozedUntil = pgTimestamptzPtr(snoozedUntil)
		out = append(out, row)
	}
	return out, rows.Err()
}

func (r *Repository) ListDueFollowUpContactRows(ctx context.Context, profileID string, horizon time.Time) ([]followUpContactRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  c.id::text,
  c.full_name,
  c.company_name,
  c.role,
  c.email,
  c.linkedin_url,
  c.relationship,
  coalesce(c.lead_status, 'new'),
  coalesce(c.next_follow_up_at, lt.follow_up_at) as due_at,
  coalesce(lt.summary, c.notes, ''),
  coalesce(la.id::text, ''),
  coalesce(la.title, ''),
  coalesce(la.status, '')
from linear_job.jobtrace_contacts c
left join lateral (
  select t.follow_up_at, t.summary, t.application_id
  from linear_job.jobtrace_contact_touches t
  where t.contact_id = c.id and t.profile_id = c.profile_id
    and t.follow_up_at is not null
  order by t.follow_up_at asc
  limit 1
) lt on true
left join lateral (
  select a.id, coalesce(nullif(trim(a.job_title), ''), 'Role') as title, a.status
  from linear_job.jobtrace_applications a
  left join linear_job.jobtrace_application_contacts ac on ac.application_id = a.id and ac.contact_id = c.id
  where a.profile_id = c.profile_id
    and a.status in ('saved', 'in_progress', 'applied', 'interviewing', 'offer')
    and (a.id = lt.application_id or ac.contact_id is not null or (c.company_name <> '' and lower(trim(a.job_company)) = lower(trim(c.company_name))))
  order by (a.id = lt.application_id) desc, (ac.contact_id is not null) desc, a.updated_at desc
  limit 1
) la on true
where c.profile_id = $1
  and coalesce(c.next_follow_up_at, lt.follow_up_at) is not null
  and coalesce(c.next_follow_up_at, lt.follow_up_at) <= $2
order by coalesce(c.next_follow_up_at, lt.follow_up_at) asc
limit 60`, pid, horizon)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]followUpContactRow, 0, 16)
	for rows.Next() {
		var row followUpContactRow
		if err := rows.Scan(
			&row.ContactID, &row.FullName, &row.CompanyName, &row.Role,
			&row.Email, &row.LinkedInURL, &row.Relationship, &row.LeadStatus,
			&row.DueAt, &row.Summary, &row.ApplicationID, &row.AppTitle, &row.AppStatus,
		); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func buildFollowUpQueue(rows []followUpCandidateRow, senderName string, now time.Time) []FollowUpQueueItem {
	return buildUnifiedFollowUpQueue(rows, nil, senderName, now)
}

func buildUnifiedFollowUpQueue(rows []followUpCandidateRow, contactRows []followUpContactRow, senderName string, now time.Time) []FollowUpQueueItem {
	items := make([]FollowUpQueueItem, 0, len(rows)+len(contactRows))
	signOff := firstNonBlank(senderName, "Candidate")
	horizon := now.Add(24 * time.Hour)

	for _, row := range rows {
		if row.SnoozedUntil != nil && row.SnoozedUntil.After(now) {
			continue
		}
		recipient := firstNonBlank(row.ContactEmail, row.CounterpartMail)
		// The contact's name greets only the contact: mail that goes to the
		// thread's counterpart instead says "Hi team".
		recipientName := ""
		if row.ContactEmail != "" || recipient == "" {
			recipientName = strings.TrimSpace(row.ContactName)
		}
		greeting := "Hi team,"
		if recipientName != "" {
			greeting = fmt.Sprintf("Hi %s,", strings.Fields(recipientName)[0])
		}

		baseItem := func(kind string, prio, days int, reason, subj, body string, dueAt *time.Time) FollowUpQueueItem {
			return FollowUpQueueItem{
				ID:             "app:" + row.AppID + ":" + kind,
				TargetType:     "application",
				ApplicationID:  row.AppID,
				ContactID:      row.ContactID,
				JobTitle:       row.Title,
				Company:        row.Company,
				Status:         row.Status,
				CadenceKind:    kind,
				Priority:       prio,
				DaysWaiting:    max(0, days),
				Reason:         reason,
				RecipientEmail: recipient,
				RecipientName:  recipientName,
				LinkedInURL:    row.ContactLinkedIn,
				ApplyURL:       row.ApplyURL,
				EmploymentType: row.EmploymentType,
				ContractType:   row.ContractType,
				LeadPriority:   row.LeadPriority,
				LeadSource:     row.LeadSource,
				NextAction:     row.NextAction,
				ThreadID:       row.ThreadID,
				SuggestedSubj:  subj,
				SuggestedBody:  body,
				DueAt:          dueAt,
			}
		}

		// 1. Explicit follow-up reminder scheduled by user (Web or Extension) — never suppressed by auto-outreach cooldown.
		if row.NextFollowUpAt != nil {
			if row.NextFollowUpAt.After(horizon) {
				continue
			}
			daysOverdue := int(now.Sub(*row.NextFollowUpAt).Hours() / 24.0)
			if daysOverdue < 0 {
				daysOverdue = 0
			}
			reason := "Scheduled follow-up due"
			if row.NextAction != "" {
				reason = row.NextAction
			} else if daysOverdue > 0 {
				reason = fmt.Sprintf("Scheduled follow-up overdue by %dd", daysOverdue)
			}
			dueCopy := *row.NextFollowUpAt
			items = append(items, baseItem(
				"explicit_reminder",
				1,
				daysOverdue,
				reason,
				fmt.Sprintf("Following up — %s (%s)", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nI wanted to follow up regarding the %s role at %s and check in on next steps or anything additional I can share.\n\nBest regards,\n%s",
					greeting, row.Title, row.Company, signOff,
				),
				&dueCopy,
			))
			continue
		}

		// Suppress automatic cadence nudges if outreach was already logged in the last 5 days.
		if row.LastOutreachAt != nil && now.Sub(*row.LastOutreachAt) < 5*24*time.Hour {
			continue
		}

		if row.PastRoundID != "" && row.PastRoundAt != nil && !row.PastRoundAt.After(now) && now.Sub(*row.PastRoundAt) <= 7*24*time.Hour {
			if (row.LastCompletedAt != nil && !row.LastCompletedAt.Before(*row.PastRoundAt)) ||
				(row.LastOutreachAt != nil && !row.LastOutreachAt.Before(*row.PastRoundAt)) {
				continue
			}
			items = append(items, baseItem(
				"post_interview_thank_you",
				1,
				int(now.Sub(*row.PastRoundAt).Hours()/24.0),
				fmt.Sprintf("Send 24h thank-you after %s", firstNonBlank(row.PastRoundName, "interview round")),
				fmt.Sprintf("Thank you — %s (%s)", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nThank you for taking the time to speak with me during the %s for the %s role at %s. I enjoyed learning more about the team's engineering priorities and am excited about the opportunity to contribute.\n\nPlease let me know if I can share any additional details.\n\nBest regards,\n%s",
					greeting, firstNonBlank(row.PastRoundName, "interview"), row.Title, row.Company, signOff,
				),
				nil,
			))
			continue
		}

		daysSilent := int(now.Sub(row.ActivityAt).Hours() / 24.0)
		isFastTrackType := row.EmploymentType == "contract" || row.EmploymentType == "part_time" || row.LeadPriority == "high"
		// Acknowledging a check-in lasts until a new stage or the next cadence.
		if completed := row.LastCompletedAt; completed != nil && !completed.Before(row.ActivityAt) {
			if row.Status != "applied" {
				continue
			}
			threshold := 3
			if daysSilent >= 14 {
				threshold = 14
			} else if daysSilent >= 7 {
				threshold = 7
			}
			if !completed.Before(row.ActivityAt.Add(time.Duration(threshold) * 24 * time.Hour)) {
				continue
			}
		}
		switch {
		case row.Status == "offer" && daysSilent >= 2:
			items = append(items, baseItem(
				"offer_checkin",
				1,
				daysSilent,
				fmt.Sprintf("Offer open %dd — confirm timeline or share questions", daysSilent),
				fmt.Sprintf("Next steps on %s offer — %s", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nThank you again for extending the offer for the %s position at %s. I'm reviewing the details carefully and wanted to check in on a couple of points ahead of finalizing my decision.\n\nBest regards,\n%s",
					greeting, row.Title, row.Company, signOff,
				),
				nil,
			))
		case row.Status == "interviewing" && daysSilent >= 5:
			items = append(items, baseItem(
				"interview_awaiting_reply",
				1,
				daysSilent,
				fmt.Sprintf("%dd since last interview update — nudge recruiter", daysSilent),
				fmt.Sprintf("Following up — %s interview at %s", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nI hope your week is going well. I wanted to follow up on my recent interview for the %s role at %s and check if there are any updates on next steps.\n\nThank you for your time,\n%s",
					greeting, row.Title, row.Company, signOff,
				),
				nil,
			))
		case row.Status == "applied" && daysSilent >= 14:
			items = append(items, baseItem(
				"applied_checkin_14d",
				2,
				daysSilent,
				fmt.Sprintf("Applied %dd ago with no reply — second check-in", daysSilent),
				fmt.Sprintf("Checking in on %s application — %s", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nI applied for the %s role at %s a couple of weeks ago and wanted to reiterate my strong interest. Happy to share any additional work samples or context that would help your review.\n\nBest regards,\n%s",
					greeting, row.Title, row.Company, signOff,
				),
				nil,
			))
		case row.Status == "applied" && daysSilent >= 7:
			items = append(items, baseItem(
				"applied_checkin_7d",
				3,
				daysSilent,
				fmt.Sprintf("Applied %dd ago — polite 1-week check-in", daysSilent),
				fmt.Sprintf("Following up: %s role at %s", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nI recently submitted my application for the %s role at %s and wanted to reach out directly to express my enthusiasm for the team's work.\n\nBest regards,\n%s",
					greeting, row.Title, row.Company, signOff,
				),
				nil,
			))
		case row.Status == "applied" && isFastTrackType && daysSilent >= 3:
			tag := "Priority"
			if row.EmploymentType == "contract" {
				tag = "Contract"
			} else if row.EmploymentType == "part_time" {
				tag = "Part-time"
			}
			items = append(items, baseItem(
				"applied_fast_checkin_3d",
				2,
				daysSilent,
				fmt.Sprintf("%s role applied %dd ago — fast-track direct follow-up", tag, daysSilent),
				fmt.Sprintf("Quick follow-up: %s at %s", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nI applied for the %s position at %s earlier this week and wanted to connect directly. I'm available to start quickly and would love to discuss how I can help the team immediately.\n\nBest regards,\n%s",
					greeting, row.Title, row.Company, signOff,
				),
				nil,
			))
		case row.Status == "in_progress" && daysSilent >= 1:
			items = append(items, baseItem("in_progress_incomplete", 1, daysSilent,
				fmt.Sprintf("Application in progress for %dd — finish submitting or update status", daysSilent),
				fmt.Sprintf("Finish application — %s (%s)", row.Title, row.Company),
				fmt.Sprintf("%s\n\nFollowing up on my %s application at %s.\n\nBest regards,\n%s", greeting, row.Title, row.Company, signOff), nil))
		case row.Status == "saved" && daysSilent >= 3:
			prio := 3
			if row.LeadPriority == "high" {
				prio = 2
			}
			items = append(items, baseItem(
				"saved_lead_unapplied",
				prio,
				daysSilent,
				fmt.Sprintf("Saved %dd ago — apply now before the early-applicant window closes, or archive", daysSilent),
				fmt.Sprintf("Application for %s — %s", row.Title, row.Company),
				fmt.Sprintf(
					"%s\n\nI'm excited to apply for the %s role at %s and wanted to reach out directly with my background.\n\nBest regards,\n%s",
					greeting, row.Title, row.Company, signOff,
				),
				nil,
			))
		}
	}

	// Merge due contact / recruiter / staffing lead follow-ups.
	for _, c := range contactRows {
		if c.DueAt.After(horizon) {
			continue
		}
		firstName := "there"
		if fields := strings.Fields(c.FullName); len(fields) > 0 && fields[0] != "" {
			firstName = fields[0]
		}
		daysOverdue := max(0, int(now.Sub(c.DueAt).Hours()/24.0))
		dueCopy := c.DueAt
		roleContext := firstNonBlank(c.AppTitle, c.Role, "open roles")
		company := firstNonBlank(c.CompanyName, "your team")
		reason := fmt.Sprintf("Follow up with %s (%s)", c.FullName, firstNonBlank(c.Relationship, "contact"))
		if daysOverdue > 0 {
			reason = fmt.Sprintf("Contact follow-up overdue %dd — %s", daysOverdue, c.FullName)
		}
		subj := fmt.Sprintf("Following up — %s", company)
		if c.AppTitle != "" {
			subj = fmt.Sprintf("Following up — %s at %s", c.AppTitle, company)
		}
		body := fmt.Sprintf(
			"Hi %s,\n\nHope your week is going smoothly. Following up on our last note about %s at %s — would love to hear if there are any updates or ways I can help.\n\nBest,\n%s",
			firstName, roleContext, company, signOff,
		)
		items = append(items, FollowUpQueueItem{
			ID:             "contact:" + c.ContactID,
			TargetType:     "contact",
			ApplicationID:  c.ApplicationID,
			ContactID:      c.ContactID,
			JobTitle:       firstNonBlank(c.AppTitle, c.Role, "Networking lead"),
			Company:        company,
			Status:         firstNonBlank(c.AppStatus, c.LeadStatus, "contact"),
			CadenceKind:    "contact_follow_up",
			Priority:       1,
			DaysWaiting:    daysOverdue,
			Reason:         reason,
			RecipientEmail: c.Email,
			RecipientName:  c.FullName,
			LinkedInURL:    c.LinkedInURL,
			NextAction:     clampLen(strings.TrimSpace(c.Summary), 180),
			SuggestedSubj:  subj,
			SuggestedBody:  body,
			DueAt:          &dueCopy,
		})
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].Priority != items[j].Priority {
			return items[i].Priority < items[j].Priority
		}
		if items[i].DaysWaiting != items[j].DaysWaiting {
			return items[i].DaysWaiting > items[j].DaysWaiting
		}
		return items[i].ID < items[j].ID
	})
	return items
}

func (h *Handler) buildFollowUpQueueForProfile(ctx context.Context, profileID, displayName string) ([]FollowUpQueueItem, error) {
	store, ok := h.repo.(followUpQueueStore)
	if !ok {
		return nil, fmt.Errorf("database not available")
	}
	rows, err := store.ListFollowUpCandidates(ctx, profileID)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	var contactRows []followUpContactRow
	if cs, ok := h.repo.(followUpContactStore); ok {
		contactRows, err = cs.ListDueFollowUpContactRows(ctx, profileID, now.Add(24*time.Hour))
		if err != nil {
			return nil, fmt.Errorf("load contact follow-ups: %w", err)
		}
	}
	senderName := strings.TrimSpace(displayName)
	if prof, err := h.repo.GetApplicantProfile(ctx, profileID); err == nil && prof != nil && strings.TrimSpace(prof.FullName) != "" {
		senderName = prof.FullName
	}
	return buildUnifiedFollowUpQueue(rows, contactRows, senderName, now), nil
}

func (h *Handler) handleListFollowUpQueue(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if _, ok := h.repo.(followUpQueueStore); !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	items, err := h.buildFollowUpQueueForProfile(ctx, p.ID, p.DisplayName)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "follow-up queue query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}
