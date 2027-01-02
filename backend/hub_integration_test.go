package jobhub

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/LinearBits/linear-job/access/accesstest"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/privacy"
)

// These run the Jobs surface against Pad's real schema (migration 377) and
// skip without a disposable database.

type pgHubProfiles struct {
	db *database.DB
}

func (p *pgHubProfiles) ProfileByID(ctx context.Context, id string) (*jobcontract.Profile, error) {
	var out jobcontract.Profile
	var email, adminRole, planID, subStatus *string
	err := p.db.Pool().QueryRow(ctx, `
select u.id::text, coalesce(u.display_name, ''), u.email, ur.role, u.is_anonymous,
       coalesce(ba.plan_id, 'free'), coalesce(ba.subscription_status, 'none')
from identity.users u
left join identity.user_roles ur on ur.user_id = u.id
left join billing.accounts ba on ba.user_id = u.id
where u.id = $1::uuid`, id).Scan(
		&out.ID, &out.DisplayName, &email, &adminRole, &out.IsAnonymous, &planID, &subStatus,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	if email != nil {
		out.Email = *email
	}
	if adminRole != nil {
		out.AdminRole = *adminRole
	}
	if planID != nil {
		out.PlanID = *planID
	}
	if subStatus != nil {
		out.SubscriptionStatus = *subStatus
	}
	return &out, nil
}

func (p *pgHubProfiles) GetPlatformAISettings(context.Context) (jobcontract.PlatformAISettings, error) {
	return jobcontract.PlatformAISettings{}, nil
}
func (p *pgHubProfiles) RecordAIUsageEvent(context.Context, jobcontract.AIUsageEvent) error {
	return nil
}
func (p *pgHubProfiles) GetAIProviderForProfile(context.Context, string, string) (jobcontract.AIProviderCredential, bool, error) {
	return jobcontract.AIProviderCredential{}, false, nil
}
func (p *pgHubProfiles) GetActiveAIProviderForProfile(context.Context, string) (jobcontract.AIProviderCredential, bool, error) {
	return jobcontract.AIProviderCredential{}, false, nil
}
func (p *pgHubProfiles) ListAIProviderIntegrations(context.Context, string) ([]jobcontract.AIProviderIntegrationStatus, error) {
	return nil, nil
}
func (p *pgHubProfiles) GetAIFeatureRoutesForProfile(context.Context, string) (map[string]jobcontract.AIFeatureRoute, error) {
	return nil, nil
}
func (p *pgHubProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}
func (p *pgHubProfiles) IsAIPlatformEligible(ctx context.Context, id string) (bool, error) {
	prof, err := p.ProfileByID(ctx, id)
	if err != nil || prof == nil {
		return false, err
	}
	return prof.HasStaffEntitlements(), nil
}
func (p *pgHubProfiles) UploadToActiveStorage(context.Context, string, string, string, []byte) (jobcontract.StorageUploadResult, error) {
	return jobcontract.StorageUploadResult{}, jobcontract.ErrStorageNotConfigured
}

type hubEnv struct {
	ctx      context.Context
	db       *database.DB
	profiles *pgHubProfiles
}

func newHubEnv(t *testing.T) *hubEnv {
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
	db := database.NewDB(pool)
	return &hubEnv{ctx: ctx, db: db, profiles: &pgHubProfiles{db: db}}
}

// member inserts a profile and loads it back the way the session would. Admin
// roles only hold on a staff address.
func (e *hubEnv) member(t *testing.T, id, adminRole string) *jobcontract.Profile {
	t.Helper()
	if _, err := e.db.Pool().Exec(e.ctx, `
insert into identity.users (id, email, display_name, is_anonymous)
values ($1::uuid, $2, 'Jobs Test', false)
on conflict (id) do nothing`, id, "jobhub-"+id[len(id)-6:]+"@linearbits.com"); err != nil {
		t.Fatal(err)
	}
	if adminRole != "" {
		if _, err := e.db.Pool().Exec(e.ctx, `
insert into identity.user_roles (user_id, role)
values ($1::uuid, $2)
on conflict (user_id) do update set role = excluded.role`, id, adminRole); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, e.db.Pool(), id)
		_, _ = e.db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, id)
	})
	p, err := e.profiles.ProfileByID(e.ctx, id)
	if err != nil || p == nil {
		t.Fatalf("load profile %s: %v", id, err)
	}
	return p
}

type pgHubProfileLookup struct {
	db *database.DB
}

func (l pgHubProfileLookup) ProfileSummaryByID(ctx context.Context, id string) (*jobcontract.ProfileSummary, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	var p jobcontract.ProfileSummary
	var email pgtype.Text
	var verifiedAt, createdAt pgtype.Timestamptz
	err := l.db.Pool().QueryRow(ctx, `
		select id::text, coalesce(display_name, ''), coalesce(avatar_seed, ''),
		       email, email_verified_at, is_anonymous, coalesce(account_status, 'active'), created_at
		from identity.users where id = $1`, uid).Scan(
		&p.ID, &p.DisplayName, &p.AvatarSeed, &email, &verifiedAt, &p.IsAnonymous, &p.AccountStatus, &createdAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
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

func (pgHubProfileLookup) ProfileSummariesByIDs(context.Context, []string) (map[string]jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected ProfileSummariesByIDs call")
}

func (pgHubProfileLookup) ProfileSummaryByVerifiedEmail(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected ProfileSummaryByVerifiedEmail call")
}

func (pgHubProfileLookup) LockProfileSummaryTx(context.Context, pgx.Tx, string) (*jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected LockProfileSummaryTx call")
}

func (pgHubProfileLookup) ListProfileSummariesWithEmail(context.Context, string, int) ([]jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected ListProfileSummariesWithEmail call")
}

func (pgHubProfileLookup) ListProfileIDsMatchingNameOrEmail(context.Context, string, int) ([]string, error) {
	return nil, errors.New("unexpected ListProfileIDsMatchingNameOrEmail call")
}

func (pgHubProfileLookup) ListProfileIDsMatchingEmail(context.Context, string, int) ([]string, error) {
	return nil, errors.New("unexpected ListProfileIDsMatchingEmail call")
}

func (e *hubEnv) mux(auth Authenticator, flags jobcontract.StaticGate) *http.ServeMux {
	hub := New(Deps{
		Pool: e.db.Pool(), Auth: auth, Profiles: e.profiles, ProfileLookup: pgHubProfileLookup{db: e.db}, Entitlements: accesstest.Engine(),
	}, Config{})
	hub.SetFeatureGate(flags)
	mux := http.NewServeMux()
	hub.Register(mux)
	return mux
}

func (e *hubEnv) hub() *Hub {
	return New(Deps{Pool: e.db.Pool(), Profiles: e.profiles, ProfileLookup: pgHubProfileLookup{db: e.db}}, Config{})
}

func call(mux *http.ServeMux, method, path, body, bearer string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	return res
}

func (e *hubEnv) count(t *testing.T, table, column, id string) int {
	t.Helper()
	var n int
	if err := e.db.Pool().QueryRow(e.ctx,
		"select count(*) from "+table+" where "+column+" = $1::uuid", id).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

var preview = jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: false}

func createExtensionToken(t *testing.T, mux *http.ServeMux) string {
	t.Helper()
	res := call(mux, http.MethodPost, "/api/extension/v1/tokens", `{"name":"Chrome"}`, "")
	if res.Code != http.StatusCreated {
		t.Fatalf("create token: %d %s", res.Code, res.Body.String())
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil || body.Token == "" {
		t.Fatalf("token response %s: %v", res.Body.String(), err)
	}
	return body.Token
}

// An extension request carries no session; during the preview it is judged by
// the profile its token belongs to.
func TestExtensionTokensFollowTheirOwnersAudience(t *testing.T) {
	e := newHubEnv(t)
	admin := e.member(t, "6b000000-0000-4000-8000-000000000001", jobcontract.RoleAdmin)
	learner := e.member(t, "6b000000-0000-4000-8000-000000000002", "")

	adminToken := createExtensionToken(t, e.mux(fakeAuth{p: admin}, preview))
	learnerToken := createExtensionToken(t, e.mux(fakeAuth{p: learner}, jobcontract.StaticGate{
		jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true,
	}))

	signedOut := e.mux(fakeAuth{}, preview)
	if res := call(signedOut, http.MethodGet, "/api/extension/v1/bootstrap", "", adminToken); res.Code != http.StatusOK {
		t.Fatalf("admin token during preview: %d %s", res.Code, res.Body.String())
	}
	if res := call(signedOut, http.MethodGet, "/api/extension/v1/bootstrap", "", learnerToken); res.Code != http.StatusForbidden {
		t.Fatalf("learner token during preview: %d, want 403", res.Code)
	}
	if res := call(signedOut, http.MethodGet, "/api/extension/v1/bootstrap", "", "ljx_not-a-real-token"); res.Code != http.StatusForbidden {
		t.Fatalf("unknown token during preview: %d, want 403", res.Code)
	}

	open := e.mux(fakeAuth{}, jobcontract.StaticGate{jobcontract.FlagJobs: true, jobcontract.FlagJobsCustomers: true})
	if res := call(open, http.MethodGet, "/api/extension/v1/bootstrap", "", learnerToken); res.Code != http.StatusOK {
		t.Fatalf("learner token with customer access: %d %s", res.Code, res.Body.String())
	}
}

// The account export carries the Jobs sections Pad's export plan does not read.
// Pad's profile erasure rules for every jobs foreign key are enforced in
// linear-bits/backend/internal/domains/identity/profile.
func TestAccountExportCoversJobsData(t *testing.T) {
	e := newHubEnv(t)
	admin := e.member(t, "6b000000-0000-4000-8000-000000000003", jobcontract.RoleAdmin)
	mux := e.mux(fakeAuth{p: admin}, preview)

	if res := call(mux, http.MethodPost, "/api/jobs/saved-searches", `{"name":"Remote Go"}`, ""); res.Code != http.StatusNotFound {
		t.Fatalf("retired catalog saved search returned %d", res.Code)
	}
	// Existing saved searches must still be exportable and erasable.
	if _, err := e.db.Exec(e.ctx, `insert into jobs.jobtrace_saved_searches(profile_id,name) values ($1,'Remote Go')`, admin.ID); err != nil {
		t.Fatal(err)
	}
	if res := call(mux, http.MethodPost, "/api/jobs/contacts", `{"fullName":"Ada Recruiter","email":"ada@example.com"}`, ""); res.Code != http.StatusCreated {
		t.Fatalf("contact: %d %s", res.Code, res.Body.String())
	}
	if res := call(mux, http.MethodPut, "/api/jobs/work-search/activities/wsa_export_fair",
		`{"date":"2026-11-02","category":"job_fair","organization":"City expo","roleOrTopic":"Hiring fair","method":"In-person"}`, ""); res.Code != http.StatusCreated {
		t.Fatalf("work-search activity: %d %s", res.Code, res.Body.String())
	}
	createExtensionToken(t, mux)
	if res := call(mux, http.MethodGet, "/api/jobs/credits", "", ""); res.Code != http.StatusOK {
		t.Fatalf("credits: %d %s", res.Code, res.Body.String())
	}

	// The host runs the privacy plan's export queries for the account export.
	want := map[string]bool{"job_saved_searches": true, "job_contacts": true, "job_work_search_activities": true}
	for _, query := range privacy.Plan().ExportQueries {
		if !want[query.Key] {
			continue
		}
		delete(want, query.Key)
		var rows int
		if err := e.db.Pool().QueryRow(e.ctx, `select count(*) from (`+query.SQL+`) exported`, admin.ID).Scan(&rows); err != nil || rows != 1 {
			t.Fatalf("export %s = %d rows err=%v, want one row", query.Key, rows, err)
		}
	}
	if len(want) != 0 {
		t.Fatalf("the privacy plan exports none of %v", want)
	}

	owned := []struct{ table, column string }{
		{"jobs.jobtrace_saved_searches", "profile_id"},
		{"jobs.jobtrace_contacts", "profile_id"},
		{"jobs.jobtrace_work_search_activities", "profile_id"},
		{"jobs.jobtrace_extension_tokens", "profile_id"},
		{"jobs.jobtrace_apply_credits", "profile_id"},
	}
	for _, o := range owned {
		if e.count(t, o.table, o.column, admin.ID) == 0 {
			t.Fatalf("%s has no row; the fixture did not write it", o.table)
		}
	}
}
