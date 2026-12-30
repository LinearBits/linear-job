package jobs

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestApplicationResumeSelectionPersistence(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	owner, other := uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into identity.users(id) values ($1),($2)`, owner, other)
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), owner, other)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id in ($1,$2)`, owner, other)
	}()
	a, b, foreign, deleted := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	va, vb, vf, vd := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	for _, row := range [][3]string{{a, va, owner}, {b, vb, owner}, {foreign, vf, other}, {deleted, vd, owner}} {
		exec(`insert into jobs.resumes(id,owner_profile_id) values ($1,$2)`, row[0], row[2])
		exec(`insert into jobs.resume_variants(id,resume_id,owner_profile_id) values ($1,$2,$3)`, row[1], row[0], row[2])
	}
	exec(`update jobs.resumes set deleted_at=now() where id=$1`, deleted)
	notes, stage := "Keep selection", "interviewing"
	for _, tc := range []struct {
		name          string
		update        ApplicationUpdate
		base, variant string
		reject        bool
	}{
		{"replace base", ApplicationUpdate{SetResume: true, ResumeID: &b}, b, "", false},
		{"unlink base", ApplicationUpdate{SetResume: true}, "", "", false},
		{"notes preserve attachment", ApplicationUpdate{Notes: &notes}, a, va, false},
		{"explicit pair", ApplicationUpdate{SetResume: true, ResumeID: &b, SetResumeVariant: true, ResumeVariantID: &vb}, b, vb, false},
		{"variant derives base", ApplicationUpdate{SetResumeVariant: true, ResumeVariantID: &vb}, b, vb, false},
		{"stage transaction", ApplicationUpdate{Status: &stage, SetResume: true, ResumeID: &b}, b, "", false},
		{"unlink variant", ApplicationUpdate{SetResumeVariant: true}, a, "", false},
		{"mismatched pair", ApplicationUpdate{SetResume: true, ResumeID: &a, SetResumeVariant: true, ResumeVariantID: &vb}, a, va, true},
		{"variant without explicit base", ApplicationUpdate{SetResume: true, SetResumeVariant: true, ResumeVariantID: &vb}, a, va, true},
		{"foreign base", ApplicationUpdate{SetResume: true, ResumeID: &foreign}, a, va, true},
		{"foreign variant", ApplicationUpdate{SetResumeVariant: true, ResumeVariantID: &vf}, a, va, true},
		{"deleted base", ApplicationUpdate{SetResume: true, ResumeID: &deleted}, a, va, true},
		{"deleted variant parent", ApplicationUpdate{SetResumeVariant: true, ResumeVariantID: &vd}, a, va, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := uuid.NewString()
			exec(`insert into jobs.jobtrace_applications(id,profile_id,status,resume_id,resume_variant_id) values ($1,$2,'saved',$3,$4)`, id, owner, a, va)
			_, err := repo.UpdateApplication(ctx, id, owner, tc.update)
			if tc.reject {
				if !errors.Is(err, errApplicationResumeSelection) {
					t.Fatalf("expected selection rejection, got %v", err)
				}
			} else if err != nil {
				t.Fatal(err)
			}
			var base, variant string
			if err := db.Pool().QueryRow(ctx, `select coalesce(resume_id::text,''),coalesce(resume_variant_id::text,'') from jobs.jobtrace_applications where id=$1`, id).Scan(&base, &variant); err != nil {
				t.Fatal(err)
			}
			if base != tc.base || variant != tc.variant {
				t.Fatalf("stored selection=(%s,%s), want (%s,%s)", base, variant, tc.base, tc.variant)
			}
		})
	}
}
