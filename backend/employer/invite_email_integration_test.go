//go:build integration

package employer

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type sentInvite struct {
	to   string
	data mail.NotificationData
}

type fakeInviteMailer struct {
	available bool
	err       error
	sent      []sentInvite
}

func (m *fakeInviteMailer) Available() bool    { return m.available }
func (m *fakeInviteMailer) AppBaseURL() string { return "https://linearbits.test" }
func (m *fakeInviteMailer) SendNotification(_ context.Context, to string, data mail.NotificationData) error {
	if m.err != nil {
		return m.err
	}
	m.sent = append(m.sent, sentInvite{to: to, data: data})
	return nil
}

type inviteResponse struct {
	Member      Membership        `json:"member"`
	EmailStatus InviteEmailStatus `json:"emailStatus"`
	Error       string            `json:"error"`
}

func inviteHarness(t *testing.T, mailer *fakeInviteMailer) (context.Context, *pgxpool.Pool, Organization, func(method, path, body string) (*httptest.ResponseRecorder, inviteResponse)) {
	t.Helper()
	ctx, pool, repo, org := employerIntegrationRepo(t)
	h := &Handler{
		repo: repo,
		auth: candidateReplyAuth{profile: &profile.Profile{ID: integrationOwnerID}},
		mail: mailer,
		now:  time.Now,
	}
	mux := http.NewServeMux()
	h.Register(mux)
	do := func(method, path, body string) (*httptest.ResponseRecorder, inviteResponse) {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method,
			"/api/employer/organizations/"+org.ID+path, strings.NewReader(body)))
		var out inviteResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec, out
	}
	return ctx, pool, org, do
}

func backdateInviteEmails(t *testing.T, ctx context.Context, pool *pgxpool.Pool, orgID string, by time.Duration) {
	t.Helper()
	if _, err := pool.Exec(ctx, `
		update jobs.employer_audit_records
		set created_at=created_at - make_interval(secs => $3)
		where organization_id=$1::uuid and action=$2`,
		orgID, inviteEmailedAction, by.Seconds()); err != nil {
		t.Fatal(err)
	}
}

func TestInvitationIsEmailedAndResendIsRateLimited(t *testing.T) {
	mailer := &fakeInviteMailer{available: true}
	ctx, pool, org, do := inviteHarness(t, mailer)

	rec, invited := do(http.MethodPost, "/members", `{"email":"Recruiter-441@Example.test","role":"recruiter"}`)
	if rec.Code != http.StatusCreated || invited.EmailStatus != InviteEmailSent || invited.Member.Status != "invited" {
		t.Fatalf("invite = %d %s", rec.Code, rec.Body.String())
	}
	if len(mailer.sent) != 1 || mailer.sent[0].to != "recruiter-441@example.test" {
		t.Fatalf("sent = %+v", mailer.sent)
	}
	data := mailer.sent[0].data
	if !strings.Contains(data.Title, "invited you to Integration Robotics’s hiring team") ||
		data.ActionURL != "https://linearbits.test/jobs/employer" ||
		!strings.Contains(data.Message, "as a recruiter") {
		t.Fatalf("invitation = %+v", data)
	}

	resend := "/members/" + invited.Member.ID + "/resend"
	rec, refused := do(http.MethodPost, resend, ``)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" ||
		!strings.Contains(refused.Error, "You can resend it in 10 minutes") {
		t.Fatalf("immediate resend = %d %s (Retry-After %q)", rec.Code, rec.Body.String(), rec.Header().Get("Retry-After"))
	}
	// Re-inviting the same address inside the window updates the invitation
	// without a second copy.
	rec, again := do(http.MethodPost, "/members", `{"email":"recruiter-441@example.test","role":"hiring_manager"}`)
	if rec.Code != http.StatusCreated || again.EmailStatus != InviteEmailRecent || again.Member.Role != RoleHiringManager {
		t.Fatalf("re-invite = %d %s", rec.Code, rec.Body.String())
	}

	for attempt := 2; attempt <= inviteEmailsPerInvitee; attempt++ {
		backdateInviteEmails(t, ctx, pool, org.ID, inviteEmailCooldown+time.Minute)
		rec, resent := do(http.MethodPost, resend, ``)
		if rec.Code != http.StatusOK || resent.EmailStatus != InviteEmailSent || resent.Member.ID != invited.Member.ID {
			t.Fatalf("resend %d = %d %s", attempt, rec.Code, rec.Body.String())
		}
	}
	if len(mailer.sent) != inviteEmailsPerInvitee {
		t.Fatalf("sent %d mails, want %d", len(mailer.sent), inviteEmailsPerInvitee)
	}
	backdateInviteEmails(t, ctx, pool, org.ID, inviteEmailCooldown+time.Minute)
	rec, capped := do(http.MethodPost, resend, ``)
	if rec.Code != http.StatusTooManyRequests || !strings.Contains(capped.Error, "emailed 3 times today") {
		t.Fatalf("resend past the daily limit = %d %s", rec.Code, rec.Body.String())
	}
}

func TestInvitationEmailFailureFreesTheResend(t *testing.T) {
	mailer := &fakeInviteMailer{available: true, err: errors.New("provider down")}
	ctx, pool, org, do := inviteHarness(t, mailer)
	rec, invited := do(http.MethodPost, "/members", `{"email":"hm-441@example.test","role":"hiring_manager"}`)
	if rec.Code != http.StatusCreated || invited.EmailStatus != InviteEmailFailed {
		t.Fatalf("invite with a failing provider = %d %s", rec.Code, rec.Body.String())
	}
	var booked int
	if err := pool.QueryRow(ctx, `
		select count(*) from jobs.employer_audit_records
		where organization_id=$1::uuid and action=$2`, org.ID, inviteEmailedAction).Scan(&booked); err != nil {
		t.Fatal(err)
	}
	if booked != 0 {
		t.Fatalf("a failed send left %d bookings; the limits must count only mail that went out", booked)
	}
	mailer.err = nil
	rec, resent := do(http.MethodPost, "/members/"+invited.Member.ID+"/resend", ``)
	if rec.Code != http.StatusOK || resent.EmailStatus != InviteEmailSent || len(mailer.sent) != 1 {
		t.Fatalf("resend after a failure = %d %s", rec.Code, rec.Body.String())
	}
}

func TestInvitationWithoutMailSaysSoAndExistingAccountsAccept(t *testing.T) {
	mailer := &fakeInviteMailer{available: false}
	_, pool, _, do := inviteHarness(t, mailer)
	rec, invited := do(http.MethodPost, "/members", `{"email":"nomail-441@example.test","role":"recruiter"}`)
	if rec.Code != http.StatusCreated || invited.EmailStatus != InviteEmailUnavailable {
		t.Fatalf("invite without mail = %d %s", rec.Code, rec.Body.String())
	}
	rec, resent := do(http.MethodPost, "/members/"+invited.Member.ID+"/resend", ``)
	if rec.Code != http.StatusOK || resent.EmailStatus != InviteEmailUnavailable {
		t.Fatalf("resend without mail = %d %s", rec.Code, rec.Body.String())
	}

	// An address that already has an account is invited like any other and
	// joins only when it accepts.
	mailer.available = true
	rec, pending := do(http.MethodPost, "/members", `{"email":"`+integrationCandidateID+`@example.test","role":"admin"}`)
	if rec.Code != http.StatusCreated || pending.Member.Status != "invited" ||
		pending.Member.ProfileID != "" || pending.Member.DisplayName != "" || pending.EmailStatus != InviteEmailSent {
		t.Fatalf("add an existing account = %d %s", rec.Code, rec.Body.String())
	}
	if len(mailer.sent) != 1 || !strings.Contains(mailer.sent[0].data.Title, "invited you to Integration Robotics") ||
		mailer.sent[0].data.ActionText != "Join the hiring team" {
		t.Fatalf("invitation mail = %+v", mailer.sent)
	}
	inviteeRepo := NewRepository(database.NewDB(pool))
	inviteeRepo.SetProfileLookup(employerDBProfileLookup{db: inviteeRepo.db})
	invitations, err := inviteeRepo.ListInvitations(context.Background(), integrationCandidateID)
	if err != nil || len(invitations) != 1 || invitations[0].ID != pending.Member.ID {
		t.Fatalf("pending invitations for the invitee = %+v, %v", invitations, err)
	}
	invitee := &Handler{
		repo: inviteeRepo,
		auth: candidateReplyAuth{profile: &profile.Profile{ID: integrationCandidateID}},
		now:  time.Now,
	}
	inviteeMux := http.NewServeMux()
	invitee.Register(inviteeMux)
	accepted := httptest.NewRecorder()
	inviteeMux.ServeHTTP(accepted, httptest.NewRequest(http.MethodPost,
		"/api/employer/invitations/"+pending.Member.ID+"/accept", nil))
	if accepted.Code != http.StatusOK || !strings.Contains(accepted.Body.String(), `"organization":{`) {
		t.Fatalf("accept = %d %s", accepted.Code, accepted.Body.String())
	}
	rec, _ = do(http.MethodPost, "/members/"+pending.Member.ID+"/resend", ``)
	if rec.Code != http.StatusConflict {
		t.Fatalf("resend to someone who joined = %d %s, want 409", rec.Code, rec.Body.String())
	}
}

func TestInvitationEmailsStopAtTheCompanyDailyLimit(t *testing.T) {
	mailer := &fakeInviteMailer{available: true}
	ctx, pool, org, do := inviteHarness(t, mailer)
	if _, err := pool.Exec(ctx, `
		insert into jobs.employer_audit_records(organization_id, actor_profile_id, action, target_type, target_id)
		select $1::uuid, $2::uuid, $3, 'membership', gen_random_uuid()::text
		from generate_series(1, $4)`,
		org.ID, integrationOwnerID, inviteEmailedAction, inviteEmailsPerOrganization); err != nil {
		t.Fatal(err)
	}
	rec, invited := do(http.MethodPost, "/members", `{"email":"capped-441@example.test","role":"recruiter"}`)
	if rec.Code != http.StatusCreated || invited.EmailStatus != InviteEmailLimited || len(mailer.sent) != 0 {
		t.Fatalf("invite past the company limit = %d %s", rec.Code, rec.Body.String())
	}
	rec, refused := do(http.MethodPost, "/members/"+invited.Member.ID+"/resend", ``)
	if rec.Code != http.StatusTooManyRequests || !strings.Contains(refused.Error, "daily limit") {
		t.Fatalf("resend past the company limit = %d %s", rec.Code, rec.Body.String())
	}
}
