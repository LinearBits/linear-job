package jobs

import (
	"context"
	"encoding/base64"
	"regexp"
	"sync"
	"testing"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestLegacyApplyInboxUpgradeKeepsRoutingAndSiteLogins(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	h := NewHandler(repo, nil, nil, nil, nil, nil)
	id := uuid.NewString()
	oldLocal := "u_" + regexp.MustCompile("-").ReplaceAllString(uuid.NewString(), "")
	oldAddress := oldLocal + "@apply.linearbits.com"
	if _, err := db.Pool().Exec(ctx, `insert into identity.users(id,email,display_name) values($1,'ada.alias@example.com','Ada Lovelace')`, id); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), id)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id=$1`, id)
	}()
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applicant_profile(profile_id,apply_inbox_local_part,apply_inbox_address,apply_inbox_enabled) values($1,$2,$3,true)`, id, oldLocal, oldAddress); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_ai_apply_settings(profile_id,site_username) values($1,'adalovelace')`, id); err != nil {
		t.Fatal(err)
	}
	candidates, err := repo.ListProfilesMissingApplyIdentity(ctx, 500)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, candidate := range candidates {
		if candidate.ProfileID == id {
			found = true
		}
	}
	if !found {
		t.Fatal("identity worker skipped a complete legacy identity")
	}
	for _, username := range []string{oldAddress, "adalovelace"} {
		encrypted, err := sharedcrypto.EncryptSecretScoped("test-password", AIApplySiteAccountScope(id, username))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := repo.UpsertSiteAccount(ctx, id, SiteAccountInput{SiteKey: username, Username: username, PasswordEnc: encrypted}); err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	addresses := make(chan string, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			p, err := repo.EnableApplyInbox(ctx, id, "")
			if err != nil {
				t.Error(err)
				return
			}
			addresses <- p.ApplyInboxAddress
		}()
	}
	wg.Wait()
	close(addresses)
	var preferred string
	for address := range addresses {
		if preferred == "" {
			preferred = address
		}
		if address != preferred {
			t.Fatal("concurrent allocations diverged")
		}
	}
	if !regexp.MustCompile(`^ada\.lovelace\.[0-9a-f]{8}@careers\.linearbits\.com$`).MatchString(preferred) {
		t.Fatalf("unexpected preferred address: %s", preferred)
	}
	for _, local := range []string{oldLocal, preferred[:len(preferred)-len("@careers.linearbits.com")]} {
		p, err := repo.GetApplicantProfileByInboxLocal(ctx, local)
		if err != nil || p == nil || p.ProfileID != id {
			t.Fatalf("alias did not resolve owner: %v %v", p, err)
		}
	}
	var count int
	if err := db.Pool().QueryRow(ctx, `select count(*) from jobs.jobtrace_apply_inbox_aliases where profile_id=$1`, id).Scan(&count); err != nil || count != 2 {
		t.Fatalf("alias count=%d err=%v", count, err)
	}
	for _, username := range []string{oldAddress, "adalovelace"} {
		a, err := repo.GetSiteAccountByKey(ctx, id, username)
		if err != nil || a == nil || a.LoginEmail != oldAddress || a.Username != username {
			t.Fatalf("saved login changed: %+v %v", a, err)
		}
		packet, err := h.runnerAccount(ctx, repo, id, &AIApplyRun{SiteKey: username}, preferred, "adalovelace", "Example")
		if err != nil || packet.Email != oldAddress || packet.Username != username || packet.Password != "test-password" || !packet.Exists {
			t.Fatalf("runner changed saved login: %v", err)
		}
		updated, err := repo.UpsertSiteAccount(ctx, id, SiteAccountInput{SiteKey: username, Username: username, Status: "verified"})
		if err != nil || updated.LoginEmail != oldAddress {
			t.Fatalf("sign-in replaced email: %+v %v", updated, err)
		}
	}
	a, err := repo.UpsertSiteAccount(ctx, id, SiteAccountInput{SiteKey: "new-site", Username: "adalovelace"})
	if err != nil || a.LoginEmail != preferred {
		t.Fatalf("new site did not use preferred address: %+v %v", a, err)
	}
	again, err := repo.EnableApplyInbox(ctx, id, "")
	if err != nil || again.ApplyInboxAddress != preferred {
		t.Fatal("preferred address was not stable")
	}
}
