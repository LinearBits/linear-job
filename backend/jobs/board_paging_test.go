package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// pagedStore answers every listing with one row and a large total.
type pagedStore struct {
	filterCaptureStore
}

func (s *pagedStore) ListJobs(_ context.Context, filter JobFilter) (JobsPage, error) {
	s.filter = filter
	return JobsPage{
		Jobs:  []JobSummary{{ID: "j1", Title: "Platform Engineer"}},
		Total: 25_000,
		Limit: int(filter.Limit),
	}, nil
}

func TestListJobsPastPagingCapIsEmptyNotARepeat(t *testing.T) {
	cases := []struct {
		offset   string
		wantJobs int
		wantSent int32
	}{
		{offset: "9990", wantJobs: 1, wantSent: 9990},
		{offset: "10000", wantJobs: 1, wantSent: maxListOffset},
		// Deeper pages used to clamp to 10,000 and repeat that page's rows.
		{offset: "10030", wantJobs: 0, wantSent: maxListOffset},
		{offset: "99999999", wantJobs: 0, wantSent: maxListOffset},
	}
	for _, tc := range cases {
		store := &pagedStore{}
		res := httptest.NewRecorder()
		listJobsHandler(store).ServeHTTP(res,
			httptest.NewRequest(http.MethodGet, "/api/jobs/jobs?limit=30&offset="+tc.offset, nil))
		if res.Code != http.StatusOK {
			t.Fatalf("offset %s: status %d", tc.offset, res.Code)
		}
		var page struct {
			Jobs  []JobSummary `json:"jobs"`
			Total int64        `json:"total"`
		}
		if err := json.Unmarshal(res.Body.Bytes(), &page); err != nil {
			t.Fatal(err)
		}
		if len(page.Jobs) != tc.wantJobs || page.Total != 25_000 {
			t.Errorf("offset %s: %d jobs, total %d; want %d jobs, total 25000", tc.offset, len(page.Jobs), page.Total, tc.wantJobs)
		}
		if page.Jobs == nil {
			t.Errorf("offset %s: jobs must be [] not null", tc.offset)
		}
		if store.filter.Offset != tc.wantSent {
			t.Errorf("offset %s: store saw offset %d, want %d", tc.offset, store.filter.Offset, tc.wantSent)
		}
	}
}
