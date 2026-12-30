//go:build integration

package jobs

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	_ "github.com/LinearBits/linear-job/privacy"
)

// Role notes and the interview pad persist per account through the real
// schema: replace, delete, the per-account cap, and privacy-plan erasure on
// account deletion.
func TestDeviceNotesRepositoryIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	member, other := uuid.NewString(), uuid.NewString()
	for _, id := range []string{member, other} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			bg := context.Background()
			_ = database.CleanProfileJobsData(bg, db.Pool(), id)
			_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, id)
		})
	}
	jobA, jobB, jobC := uuid.NewString(), uuid.NewString(), uuid.NewString()

	if note, err := repo.GetRoleNote(ctx, member, jobA); err != nil || note != nil {
		t.Fatalf("empty read = %+v, %v", note, err)
	}
	first, err := repo.PutRoleNote(ctx, member, jobA, "Referral: Dana", 2)
	if err != nil {
		t.Fatal(err)
	}
	second, err := repo.PutRoleNote(ctx, member, jobA, "Referral: Dana (Slack)", 2)
	if err != nil || second.UpdatedAt.Before(first.UpdatedAt) {
		t.Fatalf("replace = %+v, %v", second, err)
	}
	if got, err := repo.GetRoleNote(ctx, member, jobA); err != nil || got.Text != "Referral: Dana (Slack)" || got.JobID != jobA {
		t.Fatalf("read back = %+v, %v", got, err)
	}
	if got, _ := repo.GetRoleNote(ctx, other, jobA); got != nil {
		t.Fatalf("another account read %+v", got)
	}

	if _, err := repo.PutRoleNote(ctx, member, jobB, "Comp target 180k", 2); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.PutRoleNote(ctx, member, jobC, "one too many", 2); !errors.Is(err, errRoleNotesFull) {
		t.Fatalf("third note at a cap of 2 = %v", err)
	}
	if _, err := repo.PutRoleNote(ctx, member, jobB, "Comp target 190k", 2); err != nil {
		t.Fatalf("editing at the cap = %v", err)
	}
	if _, err := repo.PutRoleNote(ctx, other, jobC, "their own", 2); err != nil {
		t.Fatalf("another account's cap is its own: %v", err)
	}
	if err := repo.DeleteRoleNote(ctx, member, jobA); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.GetRoleNote(ctx, member, jobA); got != nil {
		t.Fatalf("deleted note read back %+v", got)
	}

	if pad, err := repo.GetInterviewPad(ctx, member); err != nil || pad != nil {
		t.Fatalf("empty pad = %+v, %v", pad, err)
	}
	pad := InterviewPad{Mode: "cheatsheet", PitchNotes: "Cut p99 by 40%", QuestionsToAsk: "1. On-call?", Confidence: 4}
	if _, err := repo.PutInterviewPad(ctx, member, pad); err != nil {
		t.Fatal(err)
	}
	pad.Mode, pad.Confidence, pad.DebriefTakeaways = "debrief", 2, "Mention the migration story"
	if _, err := repo.PutInterviewPad(ctx, member, pad); err != nil {
		t.Fatal(err)
	}
	got, err := repo.GetInterviewPad(ctx, member)
	if err != nil || got.Mode != "debrief" || got.Confidence != 2 || got.PitchNotes != "Cut p99 by 40%" || got.DebriefTakeaways != "Mention the migration story" || got.UpdatedAt.IsZero() {
		t.Fatalf("pad = %+v, %v", got, err)
	}

	plan, ok := profile.RegisteredPrivacyPlan()
	if !ok {
		t.Fatal("jobs privacy plan not registered")
	}
	for _, rule := range plan.ErasureRules {
		if rule.Table != "jobs.jobtrace_device_notes" {
			continue
		}
		if _, err := db.Pool().Exec(ctx, `delete from `+rule.Table+` where `+rule.Column+` = $1::uuid`, member); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Pool().Exec(ctx, `delete from identity.users where id = $1::uuid`, member); err != nil {
		t.Fatal(err)
	}
	var left int
	if err := db.Pool().QueryRow(ctx, `select count(*) from jobs.jobtrace_device_notes where profile_id = $1::uuid`, member).Scan(&left); err != nil {
		t.Fatal(err)
	}
	if left != 0 {
		t.Fatalf("%d notes outlived their account", left)
	}
}

// The routes work end to end against the schema.
func TestDeviceNoteRoutesIntegration(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	member := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, member); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), member)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, member)
	})
	mux := http.NewServeMux()
	NewHandler(NewRepository(db), fakeAuth{p: &profile.Profile{ID: member}}, richResumeSource{}, nil, nil, nil).Register(mux)
	do := func(method, path, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		return rec
	}
	job := uuid.NewString()
	if rec := do(http.MethodPut, "/api/jobs/role-notes/"+job, `{"text":"Ask about the team"}`); rec.Code != http.StatusOK {
		t.Fatalf("put role note = %d %s", rec.Code, rec.Body.String())
	}
	if rec := do(http.MethodGet, "/api/jobs/role-notes/"+job, ""); !strings.Contains(rec.Body.String(), `"text":"Ask about the team"`) {
		t.Fatalf("get role note = %d %s", rec.Code, rec.Body.String())
	}
	if rec := do(http.MethodPut, "/api/jobs/interview-pad", `{"mode":"cheatsheet","pitchNotes":"STAR","questionsToAsk":"","confidence":5,"debriefTakeaways":""}`); rec.Code != http.StatusOK {
		t.Fatalf("put pad = %d %s", rec.Code, rec.Body.String())
	}
	if rec := do(http.MethodGet, "/api/jobs/interview-pad", ""); !strings.Contains(rec.Body.String(), `"pitchNotes":"STAR"`) || !strings.Contains(rec.Body.String(), `"confidence":5`) {
		t.Fatalf("get pad = %d %s", rec.Code, rec.Body.String())
	}
}
