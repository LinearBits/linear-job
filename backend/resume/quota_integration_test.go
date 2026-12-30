//go:build integration

package resume

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/LinearBits/linear-job/access/accesstest"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestMemberResumeQuota(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	repo := NewRepository(database.NewDB(pool))
	h := &Handler{engine: accesstest.Engine()}
	p := &jobcontract.Profile{ID: uuid.NewString(), PlanID: "free", SubscriptionStatus: "active"}
	if _, err := pool.Exec(ctx, "insert into identity.users (id) values ($1)", p.ID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := database.CleanProfileJobsData(ctx, pool, p.ID); err != nil {
			t.Error(err)
		}
		if _, err := pool.Exec(ctx, "delete from identity.users where id = $1", p.ID); err != nil {
			t.Error(err)
		}
	})
	create := func(i int) error {
		quotaCtx := WithSourceLimit(ctx, h.profileSourceLimit(ctx, p))
		_, err := repo.CreateResume(quotaCtx, p.ID, fmt.Sprintf("Résumé %d", i), "cv.txt", "text/plain",
			[]byte("source"), "source", json.RawMessage(`{"summary":"Backend engineer."}`), false)
		return err
	}
	for i := 1; i <= 20; i++ {
		if i == 5 {
			if err := create(i); !errors.Is(err, ErrResumeLimitReached) {
				t.Fatalf("fifth Free résumé: %v", err)
			}
			p.PlanID = "pro"
		}
		if err := create(i); err != nil {
			t.Fatalf("create %s résumé %d: %v", p.PlanID, i, err)
		}
	}
	if err := create(21); !errors.Is(err, ErrResumeLimitReached) {
		t.Fatalf("twenty-first Pro résumé: %v", err)
	}
	p.PlanID = "free"
	if err := create(21); !errors.Is(err, ErrResumeLimitReached) {
		t.Fatalf("create beyond quota after downgrade: %v", err)
	}
	saved, err := repo.ListResumes(ctx, p.ID)
	if err != nil || len(saved) != 20 {
		t.Fatalf("résumés after downgrade: count %d, err %v", len(saved), err)
	}
}

func TestPlatformOwnerResumeQuota(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	var ownerID string
	err := pool.QueryRow(ctx, `
		select u.id::text
		from identity.users u
		join identity.user_roles ur on ur.user_id = u.id
		where ur.role = 'owner'`).Scan(&ownerID)
	if errors.Is(err, pgx.ErrNoRows) {
		var email string
		_ = pool.QueryRow(ctx, `select owner_email from identity.platform_owner_policy where singleton = true`).Scan(&email)
		if email == "" {
			email = os.Getenv("PLATFORM_ADMIN_EMAIL")
		}
		if email == "" {
			email = "admin@linearbits.com"
		}
		err = pool.QueryRow(ctx, `
			insert into identity.users (email, email_verified_at, display_name, is_anonymous)
			values ($1, now(), 'Quota test', false) returning id::text`, email).Scan(&ownerID)
		if err == nil {
			_, err = pool.Exec(ctx, `insert into identity.user_roles (user_id, role) values ($1::uuid, 'owner')`, ownerID)
		}
		if err == nil {
			t.Cleanup(func() {
				_ = database.CleanProfileJobsData(ctx, pool, ownerID)
				_, _ = pool.Exec(ctx, `delete from identity.users where id = $1::uuid`, ownerID)
			})
		}
	}
	if err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	owner := &jobcontract.Profile{ID: ownerID, AdminRole: jobcontract.RoleOwner, AccountStatus: "active"}
	ownerCtx := WithSourceLimit(ctx, sourceLimitForProfile(owner))
	limit, err := repo.ResumeSourceLimit(ownerCtx, ownerID)
	if err != nil || limit != 20 {
		t.Fatalf("owner limit = %d, err = %v", limit, err)
	}
	initial, err := repo.ListResumes(ctx, ownerID)
	if err != nil || len(initial) != 0 {
		t.Fatalf("expected an empty disposable owner's library; got %d, err = %v", len(initial), err)
	}
	var ids []string
	t.Cleanup(func() {
		for _, id := range ids {
			_, _ = pool.Exec(ctx, `delete from jobs.resumes where id = $1::uuid`, id)
		}
	})
	mapping := json.RawMessage(`{"summary":"Backend engineer."}`)
	create := func(i int) (*Resume, error) {
		return repo.CreateResume(ownerCtx, ownerID, fmt.Sprintf("Quota test %d", i), "cv.txt", "text/plain", []byte("source"), "source", mapping, false)
	}
	for i := range limit {
		res, err := create(i)
		if err != nil || res == nil {
			t.Fatalf("upload %d: %v", i+1, err)
		}
		ids = append(ids, res.ID)
	}
	if _, err := create(limit); !errors.Is(err, ErrResumeLimitReached) {
		t.Fatalf("upload beyond quota: %v", err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `select set_config('linearbits.resume_source_limit', $1::text, true)`, fmt.Sprint(limit)); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `insert into jobs.resumes (owner_profile_id) values ($1::uuid)`, ownerID); !errors.Is(normalizeResumeCreateError(err), ErrResumeLimitReached) {
		t.Fatalf("direct insertion bypassed quota: %v", err)
	}
	_ = tx.Rollback(ctx)
	if ok, err := repo.DeleteResume(ctx, ids[0], ownerID); err != nil || !ok {
		t.Fatalf("delete: %v, %v", ok, err)
	}
	if restored, err := repo.RestoreResume(ownerCtx, ids[0], ownerID, restorableAfter(time.Now())); err != nil || restored == nil {
		t.Fatalf("restore using freed slot: %v", err)
	}
	_, _ = pool.Exec(ctx, `delete from identity.users where lower(email) = 'resume-quota-staff@example.test'`)
	var memberID string
	if err := pool.QueryRow(ctx, `insert into identity.users (email, display_name, is_anonymous)
		values ('resume-quota-staff@example.test', 'Quota test staff', false) returning id::text`).Scan(&memberID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into identity.user_roles (user_id, role) values ($1::uuid, 'admin')`, memberID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = database.CleanProfileJobsData(ctx, pool, memberID)
		_, _ = pool.Exec(ctx, `delete from identity.users where id = $1::uuid`, memberID)
	})
	if limit, err := repo.ResumeSourceLimit(ctx, memberID); err != nil || limit != MaxResumesPerOwner {
		t.Fatalf("non-owner limit = %d, err = %v", limit, err)
	}
}
