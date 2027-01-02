//go:build integration

package employer

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const employerProfileSummarySelect = `
	select id::text, coalesce(display_name, ''), coalesce(avatar_seed, ''),
	       email, email_verified_at, is_anonymous, coalesce(account_status, 'active'), created_at
	from identity.users`

type employerDBProfileLookup struct {
	db *database.DB
}

func scanEmployerProfileSummary(row pgx.Row) (*profile.ProfileSummary, error) {
	var p profile.ProfileSummary
	var email pgtype.Text
	var verifiedAt, createdAt pgtype.Timestamptz
	if err := row.Scan(
		&p.ID, &p.DisplayName, &p.AvatarSeed, &email, &verifiedAt, &p.IsAnonymous, &p.AccountStatus, &createdAt,
	); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	if email.Valid {
		p.Email = email.String
	}
	if verifiedAt.Valid {
		t := verifiedAt.Time
		p.EmailVerifiedAt = &t
	}
	p.CreatedAt = database.PgTimestamptzTime(createdAt)
	return &p, nil
}

func (l employerDBProfileLookup) ProfileSummaryByID(ctx context.Context, id string) (*profile.ProfileSummary, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	return scanEmployerProfileSummary(l.db.Pool().QueryRow(ctx, employerProfileSummarySelect+` where id = $1`, uid))
}

func (l employerDBProfileLookup) ProfileSummariesByIDs(ctx context.Context, ids []string) (map[string]profile.ProfileSummary, error) {
	out := make(map[string]profile.ProfileSummary, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	uuids := make([]pgtype.UUID, 0, len(ids))
	seen := make(map[string]struct{}, len(ids))
	for _, raw := range ids {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		if _, dup := seen[trimmed]; dup {
			continue
		}
		if uid, ok := database.ResourceUUID(trimmed); ok {
			seen[trimmed] = struct{}{}
			uuids = append(uuids, uid)
		}
	}
	if len(uuids) == 0 {
		return out, nil
	}
	rows, err := l.db.Pool().Query(ctx, employerProfileSummarySelect+` where id = any($1::uuid[])`, uuids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		p, err := scanEmployerProfileSummary(rows)
		if err != nil {
			return nil, err
		}
		if p != nil {
			out[p.ID] = *p
		}
	}
	return out, rows.Err()
}

func (l employerDBProfileLookup) ProfileSummaryByVerifiedEmail(ctx context.Context, email string) (*profile.ProfileSummary, error) {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return nil, nil
	}
	return scanEmployerProfileSummary(l.db.Pool().QueryRow(ctx, employerProfileSummarySelect+`
		where lower(email) = $1
		  and email_verified_at is not null
		  and not is_anonymous
		limit 1`, normalized))
}

func (l employerDBProfileLookup) LockProfileSummaryTx(ctx context.Context, tx pgx.Tx, id string) (*profile.ProfileSummary, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	return scanEmployerProfileSummary(tx.QueryRow(ctx, employerProfileSummarySelect+` where id = $1 for update`, uid))
}

func (employerDBProfileLookup) ListProfileSummariesWithEmail(context.Context, string, int) ([]profile.ProfileSummary, error) {
	return nil, errors.New("unexpected ListProfileSummariesWithEmail call")
}

func (l employerDBProfileLookup) ListProfileIDsMatchingNameOrEmail(ctx context.Context, query string, limit int) ([]string, error) {
	q := strings.ToLower(strings.TrimSpace(query))
	if q == "" {
		return nil, nil
	}
	if limit <= 0 || limit > 1000 {
		limit = 500
	}
	rows, err := l.db.Pool().Query(ctx, `
		select id::text from identity.users
		where strpos(lower(coalesce(display_name, '')), $1) > 0
		   or strpos(lower(coalesce(email, '')), $1) > 0
		limit $2`, q, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (employerDBProfileLookup) ListProfileIDsMatchingEmail(context.Context, string, int) ([]string, error) {
	return nil, errors.New("unexpected ListProfileIDsMatchingEmail call")
}

const (
	integrationOwnerID     = "30000000-0000-4000-8000-000000000441"
	integrationCandidateID = "30000000-0000-4000-8000-000000000442"
	integrationOtherID     = "30000000-0000-4000-8000-000000000443"
)

func employerIntegrationRepo(t *testing.T) (context.Context, *pgxpool.Pool, *Repository, Organization) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	cfg, err := database.TestPoolConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	cleanup := func() {
		for _, statement := range []string{
			`delete from jobs.employer_application_submissions s
			 using jobs.employer_organizations o
			 where s.organization_id=o.id and o.created_by_profile_id=$1::uuid`,
			`delete from jobs.jobtrace_companies c
			 using jobs.employer_organizations o
			 where c.board_token='employer:' || o.id::text and o.created_by_profile_id=$1::uuid`,
			`delete from jobs.employer_organizations where created_by_profile_id=$1::uuid`,
		} {
			for _, creator := range []string{integrationOwnerID, integrationCandidateID} {
				_, _ = pool.Exec(ctx, statement, creator)
			}
		}
		_ = database.CleanProfileJobsData(context.Background(), pool, integrationOwnerID, integrationCandidateID, integrationOtherID)
		_, _ = pool.Exec(ctx, `delete from identity.users where id in ($1::uuid, $2::uuid, $3::uuid)`,
			integrationOwnerID, integrationCandidateID, integrationOtherID)
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, id := range []string{integrationOwnerID, integrationCandidateID, integrationOtherID} {
		if _, err := pool.Exec(ctx, `
			insert into identity.users (id, email, display_name, is_anonymous, email_verified_at)
			values ($1::uuid, $1::text || '@example.test', 'Hiring Integration', false, now())`, id); err != nil {
			t.Fatal(err)
		}
	}
	repo := NewRepository(database.NewDB(pool))
	repo.SetProfileLookup(employerDBProfileLookup{db: repo.db})
	org, err := repo.CreateOrganization(ctx, integrationOwnerID, "Integration Robotics", "integration-robotics-441", "", 0)
	if err != nil {
		t.Fatal(err)
	}
	return ctx, pool, repo, org
}

func TestDerivedSlugConflictIsRecognized(t *testing.T) {
	ctx, _, repo, _ := employerIntegrationRepo(t)
	_, err := repo.CreateOrganization(ctx, integrationOwnerID, "Integration Robotics", "integration-robotics-441", "", 0)
	if !isSlugConflict(err) {
		t.Fatalf("second org on the same slug: err=%v, want a slug conflict", err)
	}
}

func TestClaimRefusesTheVerifiedDomainWithoutDeadlocking(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `
		update jobs.employer_organizations
		set verification_status='verified', verification_method='dns', claimed_domain='robotics-441.test'
		where id=$1::uuid`, org.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		insert into jobs.employer_job_postings(
		  organization_id, created_by_profile_id, title, location, description, status, published_at
		) values ($1::uuid, $2::uuid, 'Platform Engineer', 'Remote', 'Own the platform.', 'published', now())`,
		org.ID, integrationOwnerID); err != nil {
		t.Fatal(err)
	}
	expires := time.Now().Add(time.Hour)
	token := sha256.Sum256([]byte("token-0"))
	if _, err := repo.CreateClaim(ctx, org.ID, integrationOwnerID, "robotics-441.test", token[:], expires); !errors.Is(err, ErrAlreadyVerified) {
		t.Fatalf("re-claiming the verified domain: err=%v, want ErrAlreadyVerified", err)
	}
	if err := repo.RequestManualVerification(ctx, org.ID, integrationOwnerID, "www.robotics-441.test"); !errors.Is(err, ErrAlreadyVerified) {
		t.Fatalf("manual review of the verified domain: err=%v, want ErrAlreadyVerified", err)
	}
	var status string
	if err := pool.QueryRow(ctx, `select verification_status from jobs.employer_organizations where id=$1::uuid`,
		org.ID).Scan(&status); err != nil || status != "verified" {
		t.Fatalf("a refused claim changed the company: status=%q err=%v", status, err)
	}

	// Claims, DNS checks and publishing on the same company, all at once, must
	// queue on their locks rather than deadlock (40P01).
	for round := 0; round < 12; round++ {
		previous := sha256.Sum256([]byte("token-" + string(rune('a'+round))))
		next := sha256.Sum256([]byte("token-" + string(rune('b'+round))))
		var wg sync.WaitGroup
		errs := make(chan error, 3)
		wg.Add(3)
		go func() {
			defer wg.Done()
			_, err := repo.CreateClaim(ctx, org.ID, integrationOwnerID, "robotics-441-next.test", next[:], expires)
			errs <- err
		}()
		go func() {
			defer wg.Done()
			errs <- repo.VerifyClaim(ctx, org.ID, integrationOwnerID, previous[:])
		}()
		go func() {
			// A posting transition locks the posting, then the organization.
			defer wg.Done()
			tx, err := pool.Begin(ctx)
			if err != nil {
				errs <- err
				return
			}
			defer database.RollbackTx(ctx, tx)
			if _, err := tx.Exec(ctx, `
				select id from jobs.employer_job_postings
				where organization_id=$1::uuid for update`, org.ID); err != nil {
				errs <- err
				return
			}
			if _, err := tx.Exec(ctx, `
				update jobs.employer_organizations set updated_at=now()
				where id=$1::uuid`, org.ID); err != nil {
				errs <- err
				return
			}
			errs <- tx.Commit(ctx)
		}()
		wg.Wait()
		close(errs)
		for err := range errs {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "40P01" {
				t.Fatalf("round %d deadlocked: %v", round, err)
			}
			if err != nil && !errors.Is(err, ErrNotFound) && !errors.Is(err, ErrAlreadyVerified) {
				t.Fatalf("round %d: %v", round, err)
			}
		}
	}
}

func TestInviteRefreshesAPendingInvitation(t *testing.T) {
	ctx, _, repo, org := employerIntegrationRepo(t)
	first, err := repo.AddMember(ctx, org.ID, integrationOwnerID, "", "recruiter-441@example.test", RoleRecruiter)
	if err != nil || first.Status != "invited" {
		t.Fatalf("invite: %+v err=%v", first, err)
	}
	again, err := repo.AddMember(ctx, org.ID, integrationOwnerID, "", "Recruiter-441@example.test", RoleHiringManager)
	if err != nil {
		t.Fatalf("re-invite failed: %v", err)
	}
	if again.ID != first.ID || again.Role != RoleHiringManager || again.Status != "invited" {
		t.Fatalf("re-invite = %+v, want the same pending invitation with the new role", again)
	}
	if _, err := repo.AddMember(ctx, org.ID, integrationOwnerID, integrationOwnerID, "", RoleAdmin); !IsConflict(err) {
		t.Fatalf("adding an active member again: err=%v, want a conflict", err)
	}
}

// An invitation waits for the invitee: an unconfirmed address sees nothing,
// a confirmed one sees the invitation but no company until it accepts, and a
// declined invitation is gone.
func TestInvitationWaitsForTheInviteeToAccept(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `update identity.users set email_verified_at=null where id=$1::uuid`, integrationCandidateID); err != nil {
		t.Fatal(err)
	}
	invited, err := repo.AddMember(ctx, org.ID, integrationOwnerID, "", integrationCandidateID+"@example.test", RoleAdmin)
	if err != nil || invited.Status != "invited" || invited.ProfileID != "" {
		t.Fatalf("invite to an unconfirmed account = %+v err=%v, want a pending invitation", invited, err)
	}
	if orgs, err := repo.ListOrganizations(ctx, integrationCandidateID); err != nil || len(orgs) != 0 {
		t.Fatalf("unconfirmed account sees %+v err=%v, want no company", orgs, err)
	}
	if _, err := repo.GetAccess(ctx, org.ID, integrationCandidateID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unconfirmed account access err=%v, want not found", err)
	}
	if pending, err := repo.ListInvitations(ctx, integrationCandidateID); err != nil || len(pending) != 0 {
		t.Fatalf("unconfirmed account invitations = %+v err=%v, want none", pending, err)
	}
	if _, err := repo.RespondToInvitation(ctx, integrationCandidateID, invited.ID, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unconfirmed account accepts: err=%v, want not found", err)
	}
	if _, err := pool.Exec(ctx, `update identity.users set email_verified_at=now() where id=$1::uuid`, integrationCandidateID); err != nil {
		t.Fatal(err)
	}
	pending, err := repo.ListInvitations(ctx, integrationCandidateID)
	if err != nil || len(pending) != 1 || pending[0].ID != invited.ID || pending[0].OrganizationID != org.ID || pending[0].Role != RoleAdmin {
		t.Fatalf("confirmed account invitations = %+v err=%v, want the one it was sent", pending, err)
	}
	if orgs, err := repo.ListOrganizations(ctx, integrationCandidateID); err != nil || len(orgs) != 0 {
		t.Fatalf("before accepting the account sees %+v err=%v, want no company", orgs, err)
	}
	if _, err := repo.RespondToInvitation(ctx, integrationOwnerID, invited.ID, true); !errors.Is(err, ErrNotFound) {
		t.Fatalf("someone else accepts the invitation: err=%v, want not found", err)
	}
	joined, err := repo.RespondToInvitation(ctx, integrationCandidateID, invited.ID, true)
	if err != nil || joined.Status != "active" || joined.ProfileID != integrationCandidateID || joined.JoinedAt == nil {
		t.Fatalf("accept = %+v err=%v", joined, err)
	}
	orgs, err := repo.ListOrganizations(ctx, integrationCandidateID)
	if err != nil || len(orgs) != 1 || orgs[0].ID != org.ID || orgs[0].Membership.Status != "active" {
		t.Fatalf("after accepting the account sees %+v err=%v, want the company", orgs, err)
	}
	if _, err := repo.RespondToInvitation(ctx, integrationCandidateID, invited.ID, false); !errors.Is(err, ErrNotFound) {
		t.Fatalf("declining an accepted seat: err=%v, want not found", err)
	}

	declined, err := repo.AddMember(ctx, org.ID, integrationOwnerID, "", "decline-441@example.test", RoleRecruiter)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		update identity.users set email='decline-441@example.test', email_verified_at=now()
		where id=$1::uuid`, integrationOtherID); err != nil {
		t.Fatal(err)
	}
	if m, err := repo.RespondToInvitation(ctx, integrationOtherID, declined.ID, false); err != nil || m.Status != "revoked" {
		t.Fatalf("decline = %+v err=%v", m, err)
	}
	if pending, err := repo.ListInvitations(ctx, integrationOtherID); err != nil || len(pending) != 0 {
		t.Fatalf("after declining: %+v err=%v, want none", pending, err)
	}
}

// One account creates at most maxOrganizationsPerAccount companies; the
// limit is checked under a per-account lock.
func TestAccountCompanyLimit(t *testing.T) {
	ctx, _, repo, _ := employerIntegrationRepo(t)
	for i := 0; i < maxOrganizationsPerAccount; i++ {
		_, err := repo.CreateOrganization(ctx, integrationCandidateID, "Limit Co", fmt.Sprintf("limit-co-441-%d", i), "", maxOrganizationsPerAccount)
		if err != nil {
			t.Fatalf("company %d: %v", i, err)
		}
	}
	if _, err := repo.CreateOrganization(ctx, integrationCandidateID, "Limit Co", "limit-co-441-over", "", maxOrganizationsPerAccount); !errors.Is(err, ErrOrganizationLimit) {
		t.Fatalf("company past the limit: err=%v, want ErrOrganizationLimit", err)
	}
	if _, err := repo.CreateOrganization(ctx, integrationCandidateID, "Limit Co", "limit-co-441-operator", "", 0); err != nil {
		t.Fatalf("operator (no limit): %v", err)
	}
}

func TestSchedulingKeepsAnOfferStageCandidateAtOffer(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	var postingID, submissionID string
	if err := pool.QueryRow(ctx, `
		insert into jobs.employer_job_postings(
		  organization_id, created_by_profile_id, title, location, description, status
		) values ($1::uuid, $2::uuid, 'Data Engineer', 'Remote', 'Pipelines.', 'draft')
		returning id::text`, org.ID, integrationOwnerID).Scan(&postingID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
		insert into jobs.employer_application_submissions(
		  organization_id, posting_id, candidate_profile_id, consent_version, consented_at, stage
		) values ($1::uuid, $2::uuid, $3::uuid, 'first-party-v1', now(), 'offer')
		returning id::text`, org.ID, postingID, integrationCandidateID).Scan(&submissionID); err != nil {
		t.Fatal(err)
	}
	start := time.Now().Add(48 * time.Hour).Truncate(time.Minute)
	if _, err := repo.CreateInterview(ctx, org.ID, submissionID, integrationOwnerID, EmployerInterview{
		StartsAt: start, EndsAt: start.Add(time.Hour), Timezone: "Europe/Zurich", Status: "scheduled",
	}); err != nil {
		t.Fatal(err)
	}
	var stage string
	var toStage *string
	if err := pool.QueryRow(ctx, `
		select s.stage, e.to_stage
		from jobs.employer_application_submissions s
		join jobs.employer_applicant_events e on e.submission_id=s.id and e.kind='interview_scheduled'
		where s.id=$1::uuid`, submissionID).Scan(&stage, &toStage); err != nil {
		t.Fatal(err)
	}
	if stage != "offer" || toStage != nil {
		t.Fatalf("after scheduling: stage=%q event to_stage=%v, want offer and no stage step", stage, toStage)
	}
	page, err := repo.ListApplicants(ctx, org.ID, ApplicantFilter{Query: "_", Limit: 10})
	if err != nil || page.Total != 0 {
		t.Fatalf("search for a literal underscore: total=%d err=%v, want 0", page.Total, err)
	}
}

func TestNonLatinCompanyNamesGetTheirOwnAddress(t *testing.T) {
	_, _, repo, _ := employerIntegrationRepo(t)
	h := &Handler{
		repo: repo,
		auth: candidateReplyAuth{profile: &profile.Profile{ID: integrationOwnerID}},
		now:  time.Now,
	}
	slugs := map[string]bool{}
	for i := 0; i < 3; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/employer/organizations",
			strings.NewReader(`{"name":"株式会社テスト"}`))
		rec := httptest.NewRecorder()
		h.handleCreateOrganization(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create %d: status %d body %s", i, rec.Code, rec.Body.String())
		}
		var body struct {
			Organization Organization `json:"organization"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(body.Organization.Slug, "company-") || slugs[body.Organization.Slug] {
			t.Fatalf("slug %q (seen: %v)", body.Organization.Slug, slugs)
		}
		slugs[body.Organization.Slug] = true
	}
}

// Re-inviting rewrites the pending row's role, so only an owner may move an
// owner invitation, the same rule UpdateMemberRole enforces.
func TestAdminCannotRewriteAnOwnerInvitation(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := repo.AddMember(ctx, org.ID, integrationOwnerID, "", "next-owner-441@example.test", RoleOwner); err != nil {
		t.Fatalf("owner invites an owner: %v", err)
	}
	admin, err := repo.AddMember(ctx, org.ID, integrationOwnerID, integrationCandidateID, "", RoleAdmin)
	if err != nil || admin.Status != "invited" {
		t.Fatalf("add an admin: %+v err=%v, want a pending invitation", admin, err)
	}
	if _, err := repo.RespondToInvitation(ctx, integrationCandidateID, admin.ID, true); err != nil {
		t.Fatalf("admin accepts: %v", err)
	}
	if _, err := repo.AddMember(ctx, org.ID, integrationCandidateID, "", "next-owner-441@example.test", RoleRecruiter); !errors.Is(err, ErrInsufficientRole) {
		t.Fatalf("admin re-invites the owner invitation as recruiter: err=%v, want ErrInsufficientRole", err)
	}
	var role string
	if err := pool.QueryRow(ctx, `
		select role from jobs.employer_memberships
		where organization_id=$1::uuid and invite_email='next-owner-441@example.test'`, org.ID).Scan(&role); err != nil || role != RoleOwner {
		t.Fatalf("owner invitation after the refused re-invite: role=%q err=%v", role, err)
	}
	// An admin still refreshes an ordinary invitation, and the owner may move
	// the owner invitation.
	if _, err := repo.AddMember(ctx, org.ID, integrationCandidateID, "", "plain-441@example.test", RoleRecruiter); err != nil {
		t.Fatal(err)
	}
	if again, err := repo.AddMember(ctx, org.ID, integrationCandidateID, "", "plain-441@example.test", RoleHiringManager); err != nil || again.Role != RoleHiringManager {
		t.Fatalf("admin re-invites a recruiter invitation: %+v err=%v", again, err)
	}
	if moved, err := repo.AddMember(ctx, org.ID, integrationOwnerID, "", "next-owner-441@example.test", RoleAdmin); err != nil || moved.Role != RoleAdmin {
		t.Fatalf("owner re-invites the owner invitation as admin: %+v err=%v", moved, err)
	}
}

func catalogJobHidden(t *testing.T, ctx context.Context, pool *pgxpool.Pool, postingID string) bool {
	t.Helper()
	var hidden bool
	if err := pool.QueryRow(ctx, `
		select j.hidden
		from jobs.employer_job_postings p
		join jobs.jobtrace_jobs j on j.id=p.catalog_job_id
		where p.id=$1::uuid`, postingID).Scan(&hidden); err != nil {
		t.Fatal(err)
	}
	return hidden
}

// A role published while a new domain claim waits for the company row must not
// stay on the board once the claim moves the company back to pending.
func TestClaimHidesARolePublishedWhileItWaited(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	if _, err := pool.Exec(ctx, `
		update jobs.employer_organizations
		set verification_status='verified', verification_method='dns', claimed_domain='robotics-441.test'
		where id=$1::uuid`, org.ID); err != nil {
		t.Fatal(err)
	}
	posting, _, err := repo.CreatePosting(ctx, org.ID, integrationOwnerID, PostingInput{
		Title: "Platform Engineer", Location: "Remote", WorkMode: "remote", EmploymentType: "full_time",
		SalaryCurrency: "USD", ApplicationRoute: "internal", ScreeningQuestions: json.RawMessage(`[]`),
		Description: "Own the robotics platform: fleet scheduling, telemetry and the deploy pipeline.",
	})
	if err != nil {
		t.Fatal(err)
	}

	// Hold the company row the way a publish does, so the claim reads the
	// (empty) set of live roles and then waits.
	publish, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer publish.Rollback(ctx)
	if _, err := publish.Exec(ctx, `
		select id from jobs.employer_organizations where id=$1::uuid for update`, org.ID); err != nil {
		t.Fatal(err)
	}
	claimed := make(chan error, 1)
	go func() {
		token := sha256.Sum256([]byte("late-publish"))
		_, err := repo.CreateClaim(ctx, org.ID, integrationOwnerID, "robotics-441-new.test", token[:], time.Now().Add(time.Hour))
		claimed <- err
	}()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var waiting int
		if err := pool.QueryRow(ctx, `
			select count(*) from pg_stat_activity
			where datname=current_database() and wait_event_type='Lock'
			  and query ilike '%employer_organizations%for update%'`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the claim never waited on the company row")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if _, err := publish.Exec(ctx, `
		update jobs.employer_job_postings
		set status='published', published_at=now(), version=version+1
		where id=$1::uuid`, posting.ID); err != nil {
		t.Fatal(err)
	}
	posting.Status = "published"
	if err := projectPostingTx(ctx, publish, &posting, true); err != nil {
		t.Fatal(err)
	}
	if err := publish.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-claimed; err != nil {
		t.Fatalf("claim: %v", err)
	}
	if !catalogJobHidden(t, ctx, pool, posting.ID) {
		t.Fatal("a role published while the claim waited is still live on a pending company")
	}

	// Editing that role while the company is pending keeps it off the board.
	current, err := repo.GetPosting(ctx, org.ID, posting.ID)
	if err != nil {
		t.Fatal(err)
	}
	input := postingToInput(current)
	input.Description += " Edited while pending."
	if _, err := repo.UpdatePosting(ctx, org.ID, posting.ID, integrationOwnerID, input, current.Version, true); err != nil {
		t.Fatal(err)
	}
	if !catalogJobHidden(t, ctx, pool, posting.ID) {
		t.Fatal("editing a live role on a pending company put it back on the board")
	}
}
