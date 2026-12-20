package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestIndexedReapplyHistoryMatchesLikeAnUnindexedOne(t *testing.T) {
	now := time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC)
	companies := []string{"", "Acme Inc.", "ACME", "Globex, LLC", "Initech"}
	titles := []string{"", "Senior Backend Engineer", "Backend Engineer", "Product Designer"}
	urls := []string{"", "https://boards.greenhouse.io/acme/jobs/1?utm_source=x", "https://Boards.greenhouse.io/acme/jobs/1/", "not a url"}
	history := reapplyHistory{days: 90, now: now}
	for i := range 60 {
		history.priors = append(history.priors, priorSubmittedRow{
			ID: fmt.Sprint("app-", i), JobID: fmt.Sprint("job-", i%7), CanonicalURL: urls[i%len(urls)],
			Company: companies[i%len(companies)], Title: titles[i%len(titles)], Status: "applied",
			AppliedAt: now.Add(-time.Duration(i*3) * 24 * time.Hour),
		})
	}
	indexed := history.indexed()
	matched := 0
	for i, company := range companies {
		for _, title := range titles {
			for _, url := range urls {
				for _, jobID := range []string{"", "job-3", "other"} {
					target := reapplyTarget{TargetID: "t", ExcludeAppID: fmt.Sprint("app-", i), JobID: jobID, CanonicalURL: url, Company: company, Title: title}
					want, got := history.match(target), indexed.match(target)
					if !reflect.DeepEqual(got, want) {
						t.Fatalf("%+v: indexed %+v, unindexed %+v", target, got, want)
					}
					if want != nil {
						matched++
					}
				}
			}
		}
	}
	if matched == 0 {
		t.Fatal("the fixture never matched, so it compared nothing")
	}
}

type batchedReapplyStore struct {
	Store
	priors                []priorSubmittedRow
	targets               map[string]jobTarget
	apps                  []Application
	err                   error
	targetReads, appReads int
}

func (s *batchedReapplyStore) ListRecentSubmittedApplications(context.Context, string, time.Time) ([]priorSubmittedRow, error) {
	return s.priors, nil
}

func (s *batchedReapplyStore) ListJobTargets(context.Context, []string, string) (map[string]jobTarget, error) {
	s.targetReads++
	return s.targets, s.err
}

func (s *batchedReapplyStore) ListApplicationsByIDs(context.Context, string, []string) ([]Application, error) {
	s.appReads++
	return s.apps, s.err
}

func reapplyCheck(t *testing.T, store Store, body string) (int, []ReapplyConflict) {
	t.Helper()
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	h.handleCheckReapplyConflicts(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/ai-apply/reapply-check", strings.NewReader(body)))
	var res struct{ Conflicts []ReapplyConflict }
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatal(err)
		}
	}
	return rec.Code, res.Conflicts
}

func TestReapplyCheckReadsEveryTargetInOneLookup(t *testing.T) {
	const jobA, jobB, hiddenJob = "aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002", "aaaaaaaa-0000-4000-8000-000000000003"
	const appA, appB = "bbbbbbbb-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002"
	store := &batchedReapplyStore{
		priors: []priorSubmittedRow{{ID: "prior", Company: "Acme Inc.", Title: "Backend Engineer", Status: "applied", AppliedAt: time.Now().Add(-24 * time.Hour)}},
		targets: map[string]jobTarget{
			jobA:      {VisibleToViewer: true, Job: JobSummary{ID: jobA, CompanyName: "Acme", Title: "Senior Backend Engineer"}},
			jobB:      {VisibleToViewer: true, Job: JobSummary{ID: "canonical-b", CompanyName: "ACME", Title: "Backend Engineer"}},
			hiddenJob: {Job: JobSummary{ID: hiddenJob, CompanyName: "Acme", Title: "Backend Engineer"}},
		},
		apps: []Application{{ID: appB, JobCompany: "Acme", JobTitle: "Backend Engineer"}, {ID: appA, JobCompany: "Acme", JobTitle: "Backend Engineer"}},
	}
	code, conflicts := reapplyCheck(t, store, fmt.Sprintf(`{"jobIds":[%q,%q,%q,"missing"],"applicationIds":[%q,%q]}`, jobB, hiddenJob, jobA, strings.ToUpper(appA), appB))
	got := make([]string, 0, len(conflicts))
	for _, c := range conflicts {
		got = append(got, c.TargetID)
	}
	if want := []string{"canonical-b", jobA, appA, appB}; code != http.StatusOK || !reflect.DeepEqual(got, want) {
		t.Fatalf("status %d, conflicts %v; want %v in request order", code, got, want)
	}
	if store.targetReads != 1 || store.appReads != 1 {
		t.Fatalf("reads: jobs %d, applications %d; want one each", store.targetReads, store.appReads)
	}
}

func TestReapplyCheckDoesNotReportAFailedLookupAsClear(t *testing.T) {
	store := &batchedReapplyStore{
		priors: []priorSubmittedRow{{ID: "prior", Company: "Acme", Title: "Backend Engineer", AppliedAt: time.Now()}},
		err:    errors.New("database unavailable"),
	}
	if code, _ := reapplyCheck(t, store, `{"jobIds":["aaaaaaaa-0000-4000-8000-000000000001"]}`); code != http.StatusInternalServerError {
		t.Fatalf("status %d, want 500", code)
	}
}

func TestFirstDistinctIDs(t *testing.T) {
	got := firstDistinctIDs([]string{" a ", "", "a", "covered", "b", "c"}, 2, map[string]bool{"covered": true})
	if want := []string{"a", "b"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}
