//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/LinearBits/linear-job/internal/careersite"
)

// Two members search the same titles; one of them skipped Capgemini in Job
// Companion.
func TestExcludedCompanyLeavesTheSearchAndNotThePipelinePostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	member, other := syncTestProfile(t, repo), syncTestProfile(t, repo)

	const skipped, kept = "capgemini", "1password"
	remove := func() {
		if _, err := db.Pool().Exec(context.Background(), `delete from linear_job.company_opening_stats where company_slug = any($1)`, []string{skipped, kept}); err != nil {
			t.Error(err)
		}
	}
	remove()
	t.Cleanup(remove)
	// More than a page of the skipped company's titles, newer than the other's.
	var openings []careersite.Opening
	for i := range openingsPageSize + 5 {
		openings = append(openings, careersite.Opening{Title: fmt.Sprintf("Zyxwv Engineer %d", i), URL: fmt.Sprintf("https://a.test/%d", i)})
	}
	if err := repo.SaveCompanyBoard(ctx, kept, careersite.Board{Total: 1, Mix: []careersite.Count{}, Openings: []careersite.Opening{{Title: "Zyxwv Engineer", URL: "https://b.test/1"}}}); err != nil {
		t.Fatal(err)
	}
	if err := repo.SaveCompanyBoard(ctx, skipped, careersite.Board{Total: len(openings), Mix: []careersite.Count{}, Openings: openings}); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateManualApplication(ctx, member, ManualApplicationInput{Title: "Architect", Company: "Capgemini", Status: "applied"}); err != nil {
		t.Fatal(err)
	}

	token, _ := mintTestConnection(t, repo, member, "Laptop")
	companion := NewHandler(repo, nil, nil, nil, nil, nil)
	if status, body := syncTestCall(t, companion, http.MethodPatch, "/api/extension/v1/excluded-companies", token, map[string]any{"add": []string{"Capgemini Inc."}}); status != http.StatusOK {
		t.Fatalf("skip = %d %v", status, body)
	}

	search := func(profileID string) (map[string]int, bool) {
		t.Helper()
		rec := serveOpenings(&Handler{repo: repo, auth: allowAuth{id: profileID}}, http.MethodGet, "/api/jobs/openings?q=zyxwv", "")
		var page struct {
			Roles []CompanyOpening
			More  bool
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &page); rec.Code != http.StatusOK || err != nil {
			t.Fatalf("search = %d %s", rec.Code, rec.Body.String())
		}
		found := map[string]int{}
		for _, role := range page.Roles {
			found[role.CompanySlug]++
		}
		return found, page.More
	}
	if found, more := search(member); len(found) != 1 || found[kept] != 1 || more {
		t.Errorf("the member sees %v, more %v", found, more)
	}
	if found, more := search(other); found[skipped] == 0 || !more {
		t.Errorf("another member sees %v, more %v", found, more)
	}
	if page, err := repo.ListApplications(ctx, member, 10, 0, "", ""); err != nil || len(page.Applications) != 1 {
		t.Errorf("the pipeline holds %d applications, %v", len(page.Applications), err)
	}

	if status, body := syncTestCall(t, companion, http.MethodPatch, "/api/extension/v1/excluded-companies", token, map[string]any{"remove": []string{"capgemini inc."}}); status != http.StatusOK {
		t.Fatalf("stop skipping = %d %v", status, body)
	}
	if found, _ := search(member); found[skipped] == 0 {
		t.Errorf("after the member stopped skipping it: %v", found)
	}
}
