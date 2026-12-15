package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

type preflightResumeStore struct{ *featureTestStore }

func (s *preflightResumeStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	return &Application{ID: id, ResumeID: strPtr(id)}, nil
}

func TestPreflightResumeRequiresActualAttachment(t *testing.T) {
	ctx := context.Background()
	h := &Handler{}
	for _, vault := range []*ApplicantProfile{
		{HasPhoto: true},
		{Extra: json.RawMessage(`{"activeResumeId":"unverified"}`)},
	} {
		if ok, _ := h.checkPreflightResume(ctx, "p1", vault, nil); ok {
			t.Fatal("profile metadata or a photo cannot prove a résumé attachment exists")
		}
	}
	h.resumes = &draftResumeSource{stubResumeSource: &stubResumeSource{latestID: "newest", latestFound: true}}
	if ok, _ := h.checkPreflightResume(ctx, "p1", &ApplicantProfile{}, nil); ok {
		t.Fatal("parsed mapping without a downloadable file cannot pass attachment readiness")
	}
}

type sharedResumePreflightStore struct{ *featureTestStore }

func (s *sharedResumePreflightStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	return &Application{ID: id, ResumeID: strPtr("shared")}, nil
}

func TestPreflightResumeBoundsTheDocumentsItLoads(t *testing.T) {
	loads := 0
	src := &stubResumeSource{ownerFile: func(id string) (string, string, []byte, bool, error) {
		loads++
		return id + ".pdf", "application/pdf", []byte("%PDF-1.7"), true, nil
	}}
	ids := make([]string, 300)
	for i := range ids {
		ids[i] = fmt.Sprintf("app-%03d", i)
	}
	h := &Handler{repo: &preflightResumeStore{&featureTestStore{}}, resumes: src}
	ok, detail := h.checkPreflightResume(context.Background(), "p1", &ApplicantProfile{}, ids)
	if !ok || loads != aiApplyBatchLimit || !strings.Contains(detail, "first 25 of 300") {
		t.Fatalf("ok=%v loads=%d detail=%q; want %d loads for a 300-run queue", ok, loads, detail, aiApplyBatchLimit)
	}

	loads = 0
	h.repo = &sharedResumePreflightStore{&featureTestStore{}}
	if ok, _ := h.checkPreflightResume(context.Background(), "p1", &ApplicantProfile{}, ids[:10]); !ok || loads != 1 {
		t.Fatalf("ok=%v loads=%d; ten applications on one résumé should load it once", ok, loads)
	}
}

func TestPreflightResumeChecksEverySelectedApplication(t *testing.T) {
	src := &stubResumeSource{
		latestID: "newest", latestFound: true,
		ownerFile: func(id string) (string, string, []byte, bool, error) {
			if id == "missing" {
				return "", "", nil, false, nil
			}
			return id + ".pdf", "application/pdf", []byte("%PDF-1.7"), true, nil
		},
	}
	h := &Handler{repo: &preflightResumeStore{&featureTestStore{}}, resumes: src}
	for _, ids := range [][]string{{"ready", "missing"}, {"missing", "ready"}} {
		if ok, _ := h.checkPreflightResume(context.Background(), "p1", &ApplicantProfile{}, ids); ok {
			t.Fatal("one valid attachment must not hide a missing selected attachment")
		}
		if src.latestCalled {
			t.Fatal("missing selected résumé must not fall back to an unrelated latest résumé")
		}
	}
	if ok, _ := h.checkPreflightResume(context.Background(), "p1", &ApplicantProfile{}, []string{"ready", "also-ready"}); !ok {
		t.Fatal("all selected attachments exist")
	}
}
