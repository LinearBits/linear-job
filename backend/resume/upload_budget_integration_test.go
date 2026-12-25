//go:build integration

package resume

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"sync/atomic"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestUploadBudgetsAcrossReplicasAndTrash(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	owner := "30000000-0000-4000-8000-000000000433"
	if _, err := pool.Exec(ctx, `insert into identity.users(id,email,display_name,is_anonymous) values($1::uuid,$1::text||'@example.test','Budgets',false)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, owner)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id=$1`, owner)
	})
	repos := []*Repository{NewRepository(database.NewDB(pool)), NewRepository(database.NewDB(pool))}
	var accepted atomic.Int64
	var workers sync.WaitGroup
	for i := 0; i < 80; i++ {
		workers.Go(func() {
			ok, err := repos[i%2].ReserveUploadProcessing(ctx, owner, 1)
			if err != nil {
				t.Error(err)
			}
			if ok {
				accepted.Add(1)
			}
		})
	}
	workers.Wait()
	if accepted.Load() != MaxResumeUploadDailyAttempts {
		t.Fatalf("attempt cap allowed %d", accepted.Load())
	}
	if _, err := pool.Exec(ctx, `update jobs.resume_upload_usage set usage_day=usage_day+1 where owner_profile_id=$1`, owner); err != nil {
		t.Fatal(err)
	}
	if ok, err := repos[0].ReserveUploadProcessing(ctx, owner, 1); err != nil || ok {
		t.Fatalf("a late request rolled the accounting day backward: %v %v", ok, err)
	}
	if _, err := pool.Exec(ctx, `update jobs.resume_upload_usage set usage_day=usage_day-1 where owner_profile_id=$1`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `update jobs.resume_upload_usage set usage_day=usage_day-1 where owner_profile_id=$1`, owner); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 10; i++ {
		if ok, err := repos[0].ReserveUploadProcessing(ctx, owner, 25<<20); err != nil || !ok {
			t.Fatalf("byte budget %d: %v %v", i, ok, err)
		}
	}
	if ok, err := repos[1].ReserveUploadProcessing(ctx, owner, 7<<20); err != nil || ok {
		t.Fatalf("byte cap: %v %v", ok, err)
	}
	var attempts int
	var bytes int64
	if err := pool.QueryRow(ctx, `select attempts,bytes_processed from jobs.resume_upload_usage where owner_profile_id=$1`, owner).Scan(&attempts, &bytes); err != nil || attempts != 10 || bytes != 250<<20 {
		t.Fatalf("reset/reservation: %d %d %v", attempts, bytes, err)
	}
	// Seed metadata-only originals, each within the 25 MiB file ceiling, in trash.
	for i := 0; i < 21; i++ {
		size := int64(25 << 20)
		if i == 20 {
			size = 11 << 20
		}
		var fileID, resumeID string
		if err := pool.QueryRow(ctx, `insert into identity.user_files(owner_profile_id,purpose,storage_key,size_bytes,sha256) values($1::uuid,'resume_original','private/resumes/'||$1::text||'/'||gen_random_uuid()::text,$2,repeat('a',64)) returning id::text`, owner, size).Scan(&fileID); err != nil {
			t.Fatal(err)
		}
		if err := pool.QueryRow(ctx, `insert into jobs.resumes(owner_profile_id,title,original_filename,content_type,file_bytes,mapping,original_file_id,deleted_at) values($1::uuid,'Retained','cv.pdf','application/pdf',null,'{}',$2::uuid,now()) returning id::text`, owner, fileID).Scan(&resumeID); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `update jobs.resumes set file_size_bytes=$2 where id=$1::uuid`, resumeID, size); err != nil {
			t.Fatal(err)
		}
	}
	accepted.Store(0)
	source := make([]byte, 1<<20)
	for i := 0; i < 12; i++ {
		workers.Go(func() {
			_, err := repos[i%2].CreateResume(ctx, owner, "New", "cv.pdf", "application/pdf", source, "", json.RawMessage(`{}`), false)
			if err == nil {
				accepted.Add(1)
			} else if !errors.Is(err, ErrResumeStorageLimitReached) {
				t.Errorf("create: %v", err)
			}
		})
	}
	workers.Wait()
	if accepted.Load() != 1 {
		t.Fatalf("retained cap admitted %d MiB with only 1 MiB free", accepted.Load())
	}
	var retained int64
	if err := pool.QueryRow(ctx, `select sum(file_size_bytes) from jobs.resumes where owner_profile_id=$1`, owner).Scan(&retained); err != nil || retained != MaxRetainedResumeBytes {
		t.Fatalf("retained=%d %v", retained, err)
	}
	if _, err := pool.Exec(ctx, `insert into jobs.resumes(owner_profile_id,title,original_filename,content_type,file_bytes,mapping,deleted_at) select $1::uuid,'Empty','resume.txt','text/plain',null,'{}',now() from generate_series(1,$2::int)`, owner, MaxRetainedResumes-22); err != nil {
		t.Fatal(err)
	}
	if _, err := repos[0].CreateResume(ctx, owner, "Overflow", "cv.txt", "text/plain", []byte("x"), "", json.RawMessage(`{}`), false); !errors.Is(err, ErrResumeRetainedLimitReached) {
		t.Fatalf("retained document cap: %v", err)
	}

}
