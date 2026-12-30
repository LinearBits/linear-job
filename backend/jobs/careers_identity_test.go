package jobs

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestNamedApplyIdentityMovesToCareers(t *testing.T) {
	local, address := existingApplyInboxIdentity(&ApplicantProfile{ApplyInboxLocalPart: "ada.1234", ApplyInboxAddress: "ada.1234@apply.linearbits.com"}, "careers.linearbits.com")
	if local != "ada.1234" || address != "ada.1234@careers.linearbits.com" {
		t.Fatalf("%s %s", local, address)
	}
}

func TestQueuedLegacyApplicationRequiresReviewBeforeSend(t *testing.T) {
	store := &guardedEmailApplyStore{}
	h := &Handler{repo: store}
	err := h.deliverEmailApplyOperation(context.Background(), EmailApplyOperation{State: "sending", FromAddress: "ada@apply.linearbits.com", BodyText: "My application."}, time.Now)
	if err == nil || !store.quarantined {
		t.Fatalf("legacy payload not quarantined: %v", err)
	}
}

func TestNamedCareersUpgradePreservesSiteLoginAndOldInboundRouting(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	id := uuid.NewString()
	local := "ada." + uuid.NewString()[:8]
	oldAddress := local + "@apply.linearbits.com"
	if _, err := db.Pool().Exec(ctx, `insert into identity.users(id,email,display_name) values($1,$2,'Ada')`, id, id+"@example.com"); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), id)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id=$1`, id)
	}()
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applicant_profile(profile_id,apply_inbox_local_part,apply_inbox_address,apply_inbox_enabled) values($1,$2,$3,true)`, id, local, oldAddress); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.UpsertSiteAccount(ctx, id, SiteAccountInput{SiteKey: "existing-employer", Username: "ada-login"}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_ai_apply_settings(profile_id,site_username) values($1,'ada-login')`, id); err != nil {
		t.Fatal(err)
	}
	pending, err := repo.ListProfilesMissingApplyIdentity(ctx, 500)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, p := range pending {
		if p.ProfileID == id {
			found = true
		}
	}
	if !found {
		t.Fatal("backfill skipped named legacy address")
	}
	got, err := repo.EnableApplyInbox(ctx, id, "")
	if err != nil {
		t.Fatal(err)
	}
	if got.ApplyInboxAddress != local+"@careers.linearbits.com" {
		t.Fatalf("preferred=%s", got.ApplyInboxAddress)
	}
	old, err := repo.GetApplicantProfileByInboxLocal(ctx, local)
	if err != nil || old == nil || old.ProfileID != id {
		t.Fatalf("lost incoming alias: %v", err)
	}
	login, err := repo.GetSiteAccountByKey(ctx, id, "existing-employer")
	if err != nil || login.LoginEmail != oldAddress {
		t.Fatalf("existing login changed: %v", err)
	}
	newLogin, err := repo.UpsertSiteAccount(ctx, id, SiteAccountInput{SiteKey: "new-employer", Username: "ada-login"})
	if err != nil || !strings.HasSuffix(newLogin.LoginEmail, "@careers.linearbits.com") {
		t.Fatalf("new login: %v", err)
	}
	again, err := repo.EnableApplyInbox(ctx, id, "")
	if err != nil || again.ApplyInboxAddress != got.ApplyInboxAddress {
		t.Fatal("upgrade is not idempotent")
	}
}

func TestApplicationLetterUsesSharedCandidateTemplate(t *testing.T) {
	_, text, page, err := buildApplyEmailContent(&ApplicantProfile{FullName: "Ada", ApplyInboxAddress: "ada@careers.linearbits.com"}, &Application{JobTitle: "Engineer", JobCompany: "Example"}, "My experience fits this role.")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(text, "My experience fits this role.") || strings.Contains(page, "LinearBits team") || strings.Contains(page, "Company &amp; services") {
		t.Fatal("application lost content or includes platform marketing")
	}
}
