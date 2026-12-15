package jobs

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestPostedSourcesHelpers(t *testing.T) {
	t.Run("isDirectATS", func(t *testing.T) {
		if !isDirectATS("greenhouse") {
			t.Errorf("expected greenhouse to be direct ATS")
		}
		if !isDirectATS("lever") {
			t.Errorf("expected lever to be direct ATS")
		}
		if !isDirectATS("workday") {
			t.Errorf("expected workday to be direct ATS")
		}
		if isDirectATS("linkedin") {
			t.Errorf("expected linkedin to not be direct ATS")
		}
		if isDirectATS("indeed") {
			t.Errorf("expected indeed to not be direct ATS")
		}
	})

	t.Run("sourceDisplayName", func(t *testing.T) {
		if got := sourceDisplayName("greenhouse"); got != "Greenhouse Direct" {
			t.Errorf("got %q, want %q", got, "Greenhouse Direct")
		}
		if got := sourceDisplayName("lever"); got != "Lever Direct" {
			t.Errorf("got %q, want %q", got, "Lever Direct")
		}
		if got := sourceDisplayName("linkedin"); got != "LinkedIn" {
			t.Errorf("got %q, want %q", got, "LinkedIn")
		}
		if got := sourceDisplayName("levels_fyi"); got != "Levels.fyi" {
			t.Errorf("got %q, want %q", got, "Levels.fyi")
		}
	})

	t.Run("computeSalaryVerdict", func(t *testing.T) {
		p25 := 140000
		median := 180000
		p75 := 220000

		if v := computeSalaryVerdict(230000, &p25, &median, &p75); v != "top_percentile" {
			t.Errorf("got %q, want %q", v, "top_percentile")
		}
		if v := computeSalaryVerdict(190000, &p25, &median, &p75); v != "above_median" {
			t.Errorf("got %q, want %q", v, "above_median")
		}
		if v := computeSalaryVerdict(150000, &p25, &median, &p75); v != "at_market" {
			t.Errorf("got %q, want %q", v, "at_market")
		}
		if v := computeSalaryVerdict(120000, &p25, &median, &p75); v != "below_median" {
			t.Errorf("got %q, want %q", v, "below_median")
		}
		if v := computeSalaryVerdict(0, &p25, &median, &p75); v != "" {
			t.Errorf("got %q, want %q", v, "")
		}
	})

	t.Run("attachTopSources keeps canonical source keys", func(t *testing.T) {
		job := &JobSummary{
			ID:          "test-job-1",
			CompanyName: "Stripe",
			CompanySlug: "stripe",
			Source:      "greenhouse",
			Title:       "Software Engineer",
		}
		repo := &Repository{}
		repo.attachTopSources(context.Background(), []*JobSummary{job})
		if len(job.TopSources) == 0 {
			t.Fatalf("expected TopSources to be non-empty")
		}
		if job.TopSources[0] != "greenhouse" {
			t.Errorf("expected greenhouse, got: %v", job.TopSources[0])
		}
	})

	t.Run("attachDetailSources fallback", func(t *testing.T) {
		now := time.Now().UTC()
		detail := &JobDetail{
			JobSummary: JobSummary{
				ID:             "test-job-2",
				CompanyName:    "Linear",
				CompanySlug:    "linear",
				Source:         "greenhouse",
				Title:          "Staff Backend Engineer",
				SalaryCurrency: "USD",
				ApplyURL:       "https://boards.greenhouse.io/linear/jobs/123",
				PostedAt:       &now,
			},
		}

		repo := &Repository{}
		repo.attachDetailSources(context.Background(), detail)
		if len(detail.Sources) == 0 {
			t.Fatalf("expected Sources to be populated")
		}
		if !detail.Sources[0].IsDirectATS {
			t.Errorf("expected direct ATS: %v", detail.Sources[0])
		}
		if detail.Sources[0].SourceName != "Greenhouse Direct" {
			t.Errorf("expected Greenhouse Direct, got %q", detail.Sources[0].SourceName)
		}
		if !strings.Contains(detail.Sources[0].ApplyURL, "greenhouse.io") {
			t.Errorf("expected greenhouse apply URL, got %q", detail.Sources[0].ApplyURL)
		}
	})
}
