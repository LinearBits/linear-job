package jobs

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestRunnerResumeSnapshotRejectsChangedFileAndPreservesSubmittedBytes(t *testing.T) {
	ctx := context.Background()
	const profileID = "owner"
	data := []byte("first revision")
	source := &stubResumeSource{
		latestID: "chosen", latestFound: true,
		ownerFile: func(id string) (string, string, []byte, bool, error) {
			if id != "chosen" {
				t.Fatalf("unexpected résumé %q", id)
			}
			return "role.pdf", "application/pdf", data, true, nil
		},
	}
	app := &Application{ID: testAppID}
	files := &fakeDurableJobsFileStore{durable: true}
	h := &Handler{repo: &fakeFeatureStore{appByID: app}, resumes: source, files: files}
	snapshot, err := h.queuedResumeSnapshot(ctx, profileID, app)
	if err != nil || snapshot == nil || snapshot.ResumeID != "chosen" {
		t.Fatalf("queue snapshot: %#v, %v", snapshot, err)
	}
	run := &AIApplyRun{ID: "run", ApplicationID: app.ID, ResumeSnapshot: snapshot}
	data = []byte("edited revision")
	if file, err := h.runnerResumeAttachment(ctx, profileID, run); file != nil || !errors.Is(err, errResumeChanged) {
		t.Fatalf("expected changed résumé rejection, got %v", err)
	}
	now := time.Now()
	snapshot.UploadedAt = &now
	key := resumeSnapshotKey(profileID, run.ID)
	files.objects = map[string][]byte{key: []byte("first revision")}
	file, err := h.runnerResumeAttachment(ctx, profileID, run)
	if err != nil || string(file.Content) != "first revision" {
		t.Fatalf("original snapshot unavailable: %v", err)
	}
	files.objects[key] = data
	if file, err := h.runnerResumeAttachment(ctx, profileID, run); err == nil || file != nil {
		t.Fatal("corrupt snapshot was served")
	}
	if file, err := h.runnerResumeAttachment(ctx, "other-owner", run); err == nil || file != nil {
		t.Fatal("another owner could access the file")
	}
}
