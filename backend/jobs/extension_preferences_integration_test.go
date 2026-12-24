//go:build integration

package jobs

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"testing"
)

func TestExtensionExcludedCompaniesPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	h := NewHandler(repo, nil, nil, nil, nil, nil)
	const path = "/api/extension/v1/excluded-companies"

	member := syncTestProfile(t, repo)
	other := syncTestProfile(t, repo)
	token, _ := mintTestConnection(t, repo, member, "Laptop")
	if _, err := repo.PatchApplyPreferences(ctx, member, ApplyPreferences{Titles: []string{"Nurse"}, ExcludedCompanies: []string{"Initech"}}, []string{"titles", "excludedCompanies"}); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.PatchApplyPreferences(ctx, other, ApplyPreferences{ExcludedCompanies: []string{"Hooli"}}, []string{"excludedCompanies"}); err != nil {
		t.Fatal(err)
	}

	// Browsers of one member skipping companies at the same moment all keep theirs.
	want := []string{"Initech"}
	var wg sync.WaitGroup
	for i := range 12 {
		name := fmt.Sprintf("Company %02d", i)
		want = append(want, name)
		wg.Go(func() {
			if status, body := syncTestCall(t, h, http.MethodPatch, path, token, map[string]any{"add": []string{name}}); status != http.StatusOK {
				t.Errorf("add %s: %d %v", name, status, body)
			}
		})
	}
	wg.Wait()
	prefs, err := repo.GetApplyPreferences(ctx, member)
	if err != nil {
		t.Fatal(err)
	}
	got := append([]string(nil), prefs.ExcludedCompanies...)
	sort.Strings(got)
	sort.Strings(want)
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("excluded = %v, want %v", got, want)
	}
	if len(prefs.Titles) != 1 || prefs.Titles[0] != "Nurse" {
		t.Fatalf("other preferences changed: %+v", prefs)
	}
	if theirs, err := repo.GetApplyPreferences(ctx, other); err != nil || len(theirs.ExcludedCompanies) != 1 {
		t.Fatalf("another member's list changed: %v %v", theirs.ExcludedCompanies, err)
	}
	if status, _ := syncTestCall(t, h, http.MethodPatch, path, "ljx_unknown", map[string]any{"add": []string{"X"}}); status != http.StatusUnauthorized {
		t.Fatalf("unknown token: %d", status)
	}
}
