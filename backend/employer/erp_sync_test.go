package employer

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestERPStatusMapping(t *testing.T) {
	for stage, want := range map[string]string{
		"new": "applied", "screening": "screening", "interview": "interview", "offer": "offer",
		"hired": "offer", "rejected": "rejected", "withdrawn": "rejected", "": "applied",
	} {
		if got := erpApplicationStatus(stage); got != want {
			t.Errorf("stage %q -> %q, want %q", stage, got, want)
		}
	}
	for status, want := range map[string]string{
		"draft": "draft", "published": "active", "paused": "inactive", "closed": "inactive",
	} {
		if got := erpPostingStatus(status); got != want {
			t.Errorf("posting %q -> %q, want %q", status, got, want)
		}
	}
}

func TestApplicationMirrorLinksBackToTheApplicant(t *testing.T) {
	link := ERPLink{OrganizationID: "org", TenantID: "tenant", CompanyID: "company"}
	submitted := time.Date(2026, 11, 30, 9, 0, 0, 0, time.UTC)
	got := applicationMirror(link, erpSyncSubmission{
		ID: "sub", OrganizationID: "org", PostingID: "post", CandidateName: " Nour ", CandidateEmail: "nour@example.com ",
		Stage: "interview", SubmittedAt: submitted,
	})
	want := ERPApplicationMirror{
		TenantID: "tenant", CompanyID: "company", ExternalID: "sub", PostingExternalID: "post",
		CandidateName: "Nour", CandidateEmail: "nour@example.com",
		ApplicantURL: "/jobs/employer/candidates?org=org&applicant=sub", Status: "interview", AppliedOn: submitted,
	}
	if got != want {
		t.Fatalf("mirror = %+v\nwant %+v", got, want)
	}
}

type recordingERP struct {
	available bool
	lookups   int
}

func (r *recordingERP) Available(context.Context) bool { return r.available }
func (r *recordingERP) AdministeredCompanies(context.Context, string) ([]ERPCompanyChoice, error) {
	return nil, nil
}
func (r *recordingERP) UpsertPosting(context.Context, ERPPostingMirror) error { return nil }
func (r *recordingERP) UpsertApplication(context.Context, ERPApplicationMirror) (ERPApplicationState, error) {
	return ERPApplicationState{}, nil
}
func (r *recordingERP) HiredApplications(context.Context, string, []string) ([]string, error) {
	return nil, nil
}
func (r *recordingERP) ApplicationForEvent(context.Context, string, string) (string, bool, error) {
	r.lookups++
	return "", false, nil
}

// Only a status move can be a hire, and nothing is asked of an ERP that is
// not served; neither needs the database.
func TestERPEventsThatCannotBeAHireAreIgnored(t *testing.T) {
	erp := &recordingERP{available: true}
	sync := &ERPSync{repo: &Repository{}, erp: erp}
	for _, eventType := range []string{"entity.created", "entity.updated", "user.created", ""} {
		sync.HandleERPEvent(context.Background(), eventType, "tenant", "entity")
	}
	sync.erp = &recordingERP{available: false}
	sync.HandleERPEvent(context.Background(), "entity.status_changed", "tenant", "entity")
	if erp.lookups != 0 {
		t.Fatalf("looked up %d events", erp.lookups)
	}
	if !isERPStatusEvent("entity.status_changed") || !isERPStatusEvent("jobapplication.hired") {
		t.Fatal("status moves and hire events are considered")
	}

	if _, err := sync.SyncOrganization(context.Background(), ERPLink{}, true); !errors.Is(err, ErrERPUnavailable) {
		t.Fatalf("sync without an ERP = %v, want ErrERPUnavailable", err)
	}
	var unwired *ERPSync
	unwired.submissionChanged("sub")
	(&ERPSync{}).submissionChanged("sub")
}

func TestERPSyncWatermarkWaitsForAFullPostingBatch(t *testing.T) {
	started := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	since := started.Add(-time.Hour)
	after := func(last time.Time) time.Time { return last.Add(erpSyncOverlap + time.Microsecond) }
	lastPosting := started.Add(-30 * time.Minute)
	postings := make([]erpSyncPosting, erpSyncBatch)
	postings[len(postings)-1].UpdatedAt = lastPosting
	if got := erpSyncWatermark(started, &since, postings, nil); !got.Equal(after(lastPosting)) {
		t.Fatalf("full posting batch watermark = %v, want %v", got, after(lastPosting))
	}
	lastSubmission := started.Add(-45 * time.Minute)
	submissions := make([]erpSyncSubmission, erpSyncBatch)
	submissions[len(submissions)-1].UpdatedAt = lastSubmission
	if got := erpSyncWatermark(started, &since, postings, submissions); !got.Equal(after(lastSubmission)) {
		t.Fatalf("earliest full batch should win: %v", got)
	}
	if got := erpSyncWatermark(started, &since, postings[:1], submissions[:1]); !got.Equal(started) {
		t.Fatalf("a pass that read everything = %v, want %v", got, started)
	}
	if got := erpSyncWatermark(started, nil, postings, submissions); !got.Equal(after(lastSubmission)) {
		t.Fatalf("a full replay that hit the batch limit must wait at %v, got %v", after(lastSubmission), got)
	}
	if got := erpSyncWatermark(started, nil, postings[:1], submissions[:1]); !got.Equal(started) {
		t.Fatalf("a full replay that drained everything = %v, want %v", got, started)
	}
}

// A batch whose rows all share one updated_at (one transaction's now()) must
// still move the next pass past that timestamp: the window read the whole
// group, so resuming at it would only read the same batch forever.
func TestERPSyncWatermarkMovesPastATimestampSharedByAFullBatch(t *testing.T) {
	started := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	shared := started.Add(-time.Hour)
	since := shared
	postings := make([]erpSyncPosting, erpSyncBatch)
	for i := range postings {
		postings[i].UpdatedAt = shared
	}
	next := erpSyncWatermark(started, &since, postings, nil).Add(-erpSyncOverlap)
	if !next.After(shared) {
		t.Fatalf("next pass starts at %v, want after the shared timestamp %v", next, shared)
	}
}

func TestRecordSyncFailureSummarizesFirstErrorAndClampsLength(t *testing.T) {
	var report ERPSyncReport
	recordSyncFailure(&report, errors.New("  first\n\n  error message  "))
	recordSyncFailure(&report, errors.New("second error should not overwrite first"))
	if report.Failed != 2 || report.LastErrorSummary != "first error message" {
		t.Fatalf("report = %+v", report)
	}
}

func TestERPRetryDelayAndTruncateSyncError(t *testing.T) {
	want := map[int]time.Duration{
		0: 5 * time.Minute,
		1: 5 * time.Minute,
		2: 15 * time.Minute,
		3: time.Hour,
		4: 6 * time.Hour,
		5: 24 * time.Hour,
		9: 24 * time.Hour,
	}
	for attempts, d := range want {
		if got := erpRetryDelay(attempts); got != d {
			t.Errorf("erpRetryDelay(%d) = %v, want %v", attempts, got, d)
		}
	}
	if got := truncateSyncError(nil); got != "" {
		t.Errorf("truncateSyncError(nil) = %q", got)
	}
	long := make([]byte, 400)
	for i := range long {
		long[i] = 'a'
	}
	if got := truncateSyncError(errors.New(string(long))); len([]rune(got)) != 300 || got[297:] != "..." {
		t.Errorf("truncateSyncError length = %d, tail = %q", len([]rune(got)), got[len(got)-3:])
	}
}
