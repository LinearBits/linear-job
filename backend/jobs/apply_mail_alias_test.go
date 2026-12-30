package jobs

import (
	"context"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type applyInboxEndpointStore struct {
	Store
	enableCalls int
	profile     *ApplicantProfile
}

func (s *applyInboxEndpointStore) EnableApplyInbox(context.Context, string, string) (ApplicantProfile, error) {
	s.enableCalls++
	return ApplicantProfile{ApplyInboxAddress: "u_test@careers.example", ApplyInboxEnabled: true}, nil
}

func (s *applyInboxEndpointStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return s.profile, nil
}

type impersonatingApplyInboxAuth struct{ fakeAuth }

func (impersonatingApplyInboxAuth) IsImpersonating(context.Context) bool { return true }

func TestNewApplyInboxLocalPartUsesMeaningfulName(t *testing.T) {
	local, err := newApplyInboxLocalPart("Ada Lovelace", "ada@example.com")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(local, "ada.lovelace.") {
		t.Fatalf("local part = %q", local)
	}
	random, err := hex.DecodeString(strings.TrimPrefix(local, "ada.lovelace."))
	if err != nil || len(random) != 4 {
		t.Fatalf("random bytes = %d, error = %v", len(random), err)
	}
}

func TestApplyInboxNameStemFallbacks(t *testing.T) {
	for _, tc := range []struct{ name, email, stem string }{
		{"", "ada.lovelace+jobs@example.com", "ada.lovelace"},
		{"  Ada -- Lovelace  ", "", "ada.lovelace"},
		{"李", "ada@example.com", "ada"},
		{"", "", "applicant"},
		{strings.Repeat("a", 80), "", strings.Repeat("a", 24)},
	} {
		local, err := newApplyInboxLocalPart(tc.name, tc.email)
		if err != nil || !strings.HasPrefix(local, tc.stem+".") || len(local) > 33 {
			t.Errorf("name %q email %q: local = %q, error = %v", tc.name, tc.email, local, err)
		}
	}
}

func TestExistingApplyInboxIdentityRemainsStable(t *testing.T) {
	local, address := existingApplyInboxIdentity(&ApplicantProfile{
		ApplyInboxLocalPart: "u_existing",
		ApplyInboxAddress:   "u_existing@old.example",
	}, "new.example")
	if local != "u_existing" || address != "u_existing@old.example" {
		t.Fatalf("identity changed to %q %q", local, address)
	}
}

func TestEnableApplyInboxProvisionsOnceAndReusesAddress(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id, display_name, email) values ($1::uuid, 'Ada Lovelace', 'ada@example.test')`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()

	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	first, err := repo.EnableApplyInbox(ctx, profileID, "careers.example")
	if err != nil || !first.ApplyInboxEnabled || first.ApplyInboxAddress == "" {
		t.Fatalf("first inbox = %+v, error = %v", first, err)
	}
	if !strings.HasPrefix(first.ApplyInboxAddress, "ada.lovelace.") {
		t.Fatalf("inbox did not use the account name before the applicant profile was filled: %q", first.ApplyInboxAddress)
	}
	second, err := repo.EnableApplyInbox(ctx, profileID, "careers.example")
	if err != nil || second.ApplyInboxAddress != first.ApplyInboxAddress || second.ApplyInboxLocalPart != first.ApplyInboxLocalPart {
		t.Fatalf("repeat inbox changed the alias: first = %q, second = %q, error = %v", first.ApplyInboxAddress, second.ApplyInboxAddress, err)
	}
}

func TestApplicationContactUsesAliasWithoutMutatingPersonalEmail(t *testing.T) {
	vault := ApplicantProfile{
		FullName:          "Ada Lovelace",
		Email:             "ada@personal.example",
		ApplyInboxAddress: "u_ada@careers.example",
	}
	applicationProfile := applicantProfileForApplication(vault)
	if applicationProfile.Email != vault.ApplyInboxAddress {
		t.Fatalf("application email = %q", applicationProfile.Email)
	}
	if vault.Email != "ada@personal.example" {
		t.Fatalf("personal email was mutated to %q", vault.Email)
	}

	_, text, _, err := buildApplyEmailContent(&vault, &Application{
		JobTitle:   "Platform Engineer",
		JobCompany: "Acme",
	}, "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, "Email: "+vault.ApplyInboxAddress) {
		t.Fatalf("application content omitted alias: %q", text)
	}
	if strings.Contains(text, vault.Email) {
		t.Fatalf("application content exposed personal email: %q", text)
	}
}

// The apply inbox is always on: free accounts get one, and there is no
// route that turns it off.
func TestApplyInboxEndpointsProvisionFreeAccountsAndNeverDisable(t *testing.T) {
	store := &applyInboxEndpointStore{}
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: testProfileID, PlanID: "free"}}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/apply-inbox/enable", nil))
	if res.Code != http.StatusOK || store.enableCalls != 1 {
		t.Fatalf("enable = %d (%d calls): %s", res.Code, store.enableCalls, res.Body.String())
	}
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/apply-inbox/disable", nil))
	if res.Code != http.StatusNotFound || store.enableCalls != 1 {
		t.Fatalf("disable = %d (%d enable calls), want no such route", res.Code, store.enableCalls)
	}
}

func TestApplyInboxEndpointsReportUnavailableMailDomain(t *testing.T) {
	t.Setenv("CAREERS_MAIL_DOMAIN", "")
	t.Setenv("APPLY_MAIL_DOMAIN", "")
	store := &applyInboxEndpointStore{}
	mailSvc := mail.NewService(nil, mail.ConfigFromEnv())
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: testProfileID}}, nil, nil, nil, mailSvc)
	mux := http.NewServeMux()
	h.Register(mux)

	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/apply-inbox/enable", nil))
	if res.Code != http.StatusServiceUnavailable || !strings.Contains(res.Body.String(), errApplyInboxUnavailable.Error()) {
		t.Fatalf("enable status = %d: %s", res.Code, res.Body.String())
	}
	if store.enableCalls != 0 {
		t.Fatalf("enable calls = %d", store.enableCalls)
	}
}

func TestApplyInboxHealthNeverReportsActiveWithoutProviders(t *testing.T) {
	store := &applyInboxEndpointStore{profile: &ApplicantProfile{
		Email:             "ada@example.com",
		ApplyInboxAddress: "u_ada@careers.example",
		ApplyInboxEnabled: true,
	}}
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: testProfileID}}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/apply-inbox/health", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if !strings.Contains(res.Body.String(), `"status":"degraded"`) ||
		!strings.Contains(res.Body.String(), `"active":false`) {
		t.Fatalf("health falsely reported active: %s", res.Body.String())
	}
}

func TestApplyInboxHealthRequiresEveryProviderCheck(t *testing.T) {
	store := &applyInboxEndpointStore{profile: &ApplicantProfile{
		ApplyInboxAddress: "u_ada@careers.example",
		ApplyInboxEnabled: true,
	}}
	svc := mail.NewService(&fakeDeliverer{}, mail.Config{
		ApplyMailDomain:     "careers.example",
		ResendWebhookSecret: "test-secret",
	})
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: testProfileID, Email: "account@example.com"}}, nil, nil, nil, svc)
	h.applyInboxMXHealthy = func(context.Context, string) bool { return true }
	mux := http.NewServeMux()
	h.Register(mux)

	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/apply-inbox/health", nil))
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"active":true`) {
		t.Fatalf("health did not report active: status=%d body=%s", res.Code, res.Body.String())
	}
}

func TestApplyInboxHealthUsesAccountEmailForForwarding(t *testing.T) {
	store := &applyInboxEndpointStore{profile: &ApplicantProfile{
		Email:             "editable@example.com",
		ApplyInboxAddress: "u_ada@careers.example",
		ApplyInboxEnabled: true,
	}}
	svc := mail.NewService(&fakeDeliverer{}, mail.Config{
		ApplyMailDomain:     "careers.example",
		ResendWebhookSecret: "test-secret",
	})
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: testProfileID}}, nil, nil, nil, svc)
	h.applyInboxMXHealthy = func(context.Context, string) bool { return true }
	mux := http.NewServeMux()
	h.Register(mux)

	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/apply-inbox/health", nil))
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"status":"degraded"`) ||
		!strings.Contains(res.Body.String(), `"forwarding":false`) {
		t.Fatalf("health used editable email as the forwarding destination: status=%d body=%s", res.Code, res.Body.String())
	}
}

func TestApplicantProfileGetProvisionsInbox(t *testing.T) {
	store := &applyInboxEndpointStore{}
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: testProfileID}}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/applicant-profile", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.enableCalls != 1 || !strings.Contains(res.Body.String(), "u_test@careers.example") {
		t.Fatalf("provision calls = %d, body = %s", store.enableCalls, res.Body.String())
	}
}

func TestApplicantProfileGetDoesNotProvisionWhileImpersonating(t *testing.T) {
	vault := &ApplicantProfile{FullName: "Read only"}
	store := &applyInboxEndpointStore{profile: vault}
	h := newTestHandler(
		store,
		impersonatingApplyInboxAuth{fakeAuth{p: &profile.Profile{ID: testProfileID}}},
		nil, nil, nil, nil,
	)
	mux := http.NewServeMux()
	h.Register(mux)

	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/applicant-profile", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	if store.enableCalls != 0 {
		t.Fatalf("provisioned %d times while impersonating", store.enableCalls)
	}
}
