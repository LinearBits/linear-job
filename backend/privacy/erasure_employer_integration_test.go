package privacy

import (
	"context"
	"net"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func openPrivacyTestPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	host := cfg.ConnConfig.Host
	if !strings.Contains(strings.ToLower(cfg.ConnConfig.Database), "test") || (host != "localhost" && !net.ParseIP(host).IsLoopback()) {
		t.Fatalf("refusing to use non-test database %q", cfg.ConnConfig.Database)
	}
	pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(context.Background(), pool); err != nil {
		t.Fatal(err)
	}
	return pool
}

// Erasing a candidate clears what they wrote wherever it was copied: their
// messages on the employer's thread, the members' notices that quote or name
// them, and those notices' emails, which are no longer sent.
func TestCandidateErasureScrubsTheirWordsFromEmployerRows(t *testing.T) {
	pool := openPrivacyTestPool(t)
	ctx := context.Background()
	candidate, member := uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	scalar := func(sql string, args ...any) string {
		t.Helper()
		var out string
		if err := pool.QueryRow(ctx, sql, args...).Scan(&out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	exec(`insert into identity.users (id, display_name) values ($1::uuid, 'Grace Candidate'), ($2::uuid, 'Hiring Member')`, candidate, member)
	var orgID string
	t.Cleanup(func() {
		bg := context.Background()
		if orgID != "" {
			_, _ = pool.Exec(bg, `delete from jobs.employer_interview_scorecards where organization_id = $1::uuid`, orgID)
			_, _ = pool.Exec(bg, `delete from jobs.notification_email_outbox where organization_id = $1::uuid`, orgID)
			_, _ = pool.Exec(bg, `delete from jobs.employer_organizations where id = $1::uuid`, orgID)
		}
		_, _ = pool.Exec(bg, `delete from jobs.offer_share_links where owner_profile_id in ($1::uuid, $2::uuid)`, candidate, member)
		_, _ = pool.Exec(bg, `delete from identity.users where id in ($1::uuid, $2::uuid)`, candidate, member)
	})
	orgID = scalar(`insert into jobs.employer_organizations (name, slug, created_by_profile_id)
values ('Erasure Test Co', $1, $2::uuid) returning id::text`, "erasure-"+candidate[:8], member)
	postingID := scalar(`insert into jobs.employer_job_postings (organization_id, created_by_profile_id, title)
values ($1::uuid, $2::uuid, 'Compiler Engineer') returning id::text`, orgID, member)
	submissionID := scalar(`insert into jobs.employer_application_submissions
  (organization_id, posting_id, candidate_profile_id, consent_version, consented_at, cover_letter)
values ($1::uuid, $2::uuid, $3::uuid, 'v1', now(), 'Dear team') returning id::text`, orgID, postingID, candidate)
	eventID := scalar(`insert into jobs.employer_applicant_events (organization_id, submission_id, kind)
values ($1::uuid, $2::uuid, 'submitted') returning id::text`, orgID, submissionID)
	threadID := scalar(`insert into jobs.employer_message_threads (organization_id, submission_id, candidate_email)
values ($1::uuid, $2::uuid, 'grace@example.test') returning id::text`, orgID, submissionID)
	candidateMsg := scalar(`insert into jobs.employer_messages (organization_id, thread_id, direction, body)
values ($1::uuid, $2::uuid, 'candidate', 'I live at 1 Private Lane') returning id::text`, orgID, threadID)
	employerMsg := scalar(`insert into jobs.employer_messages (organization_id, thread_id, direction, body)
values ($1::uuid, $2::uuid, 'employer', 'Thanks for applying') returning id::text`, orgID, threadID)
	exec(`insert into jobs.employer_notifications (organization_id, profile_id, kind, title, body, submission_id)
values ($1::uuid, $2::uuid, 'new_application', 'New application: Compiler Engineer', 'Grace Candidate applied for Compiler Engineer.', $3::uuid),
       ($1::uuid, $2::uuid, 'candidate_reply', 'Candidate reply: Compiler Engineer', 'A candidate replied: I live at 1 Private Lane', $3::uuid),
       ($1::uuid, $2::uuid, 'stage_change', 'Compiler Engineer application updated', 'Moved from New to Screen.', $3::uuid)`, orgID, member, submissionID)
	exec(`insert into jobs.notification_email_outbox (profile_id, organization_id, workspace, event, dedupe_key, to_address, subject, body_text, cadence)
values ($1::uuid, $2::uuid, 'employer', 'new_application', $3, 'member@example.test', 'New application', 'Grace Candidate applied.', 'immediate')`,
		member, orgID, "application-event:"+eventID+":employer:"+member)
	exec(`insert into jobs.employer_interview_scorecards (organization_id, posting_id, submission_id, interviewer_profile_id, stage, overall_score, recommendation, rubric, summary)
values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'onsite', 4, 'yes', '[{"label":"Systems","score":4}]'::jsonb, 'Strong candidate Grace')`, orgID, postingID, submissionID, member)
	exec(`insert into jobs.offer_share_links (owner_profile_id, slug, title, snapshot, expires_at)
values ($1::uuid, 'share-slug-test-0001', 'Offer Comp', '{}'::jsonb, now() + interval '7 days')`, candidate)
	exec(`insert into jobs.notification_email_outbox (profile_id, organization_id, workspace, event, dedupe_key, to_address, subject, body_text, cadence, delivered_at)
values ($1::uuid, $2::uuid, 'employer', 'candidate_reply', $3, 'member@example.test', 'Candidate reply', 'I live at 1 Private Lane', 'immediate', now())`,
		member, orgID, "candidate-message:"+candidateMsg+":employer:"+member)

	exec(erasureRule(t, "jobs.employer_application_submissions", "candidate_profile_id").SQL, candidate)

	if got := scalar(`select body from jobs.employer_messages where id = $1`, candidateMsg); got != erasedCandidateText {
		t.Errorf("candidate message = %q, want the placeholder", got)
	}
	if got := scalar(`select body from jobs.employer_messages where id = $1`, employerMsg); got != "Thanks for applying" {
		t.Errorf("the employer's own message changed: %q", got)
	}
	if got := scalar(`select string_agg(kind || '=' || body, ',' order by kind) from jobs.employer_notifications where submission_id = $1::uuid`, submissionID); got != "candidate_reply=,new_application=,stage_change=Moved from New to Screen." {
		t.Errorf("notices after erasure = %q", got)
	}
	if got := scalar(`select string_agg(event || ':' || body_text || ':' || (suppressed_at is not null)::text, ',' order by event)
from jobs.notification_email_outbox where organization_id = $1::uuid`, orgID); got != "candidate_reply:"+erasedCandidateText+":false,new_application:"+erasedCandidateText+":true" {
		t.Errorf("notice emails after erasure = %q", got)
	}
	if got := scalar(`select candidate_email || '|' || cover_letter from jobs.employer_message_threads t join jobs.employer_application_submissions s on s.id = t.submission_id where t.id = $1::uuid`, threadID); got != "|" {
		t.Errorf("thread address and cover letter = %q, want both cleared", got)
	}
	if got := scalar(`select count(*)::text from jobs.employer_interview_scorecards where submission_id = $1::uuid`, submissionID); got != "0" {
		t.Errorf("scorecards remaining after candidate erasure = %s, want 0", got)
	}
	shareRule := erasureRule(t, "jobs.offer_share_links", "owner_profile_id")
	if shareRule.Action != "delete" {
		t.Errorf("offer_share_links erasure action = %q, want delete", shareRule.Action)
	}
	exec(`delete from jobs.offer_share_links where owner_profile_id = $1::uuid`, candidate)
	if got := scalar(`select count(*)::text from jobs.offer_share_links where owner_profile_id = $1::uuid`, candidate); got != "0" {
		t.Errorf("offer share links remaining after candidate erasure = %s, want 0", got)
	}
}
