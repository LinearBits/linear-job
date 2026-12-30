//go:build integration

package jobs

import (
	"bytes"
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestApplicantPhotoObjectStoragePostgres(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	const ownerID = "30000000-0000-4000-8000-000000000772"
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), `delete from jobs.jobtrace_applicant_photos where profile_id = $1::uuid`, ownerID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, ownerID)
	}
	cleanup()
	t.Cleanup(cleanup)

	if _, err := pool.Exec(ctx, `
insert into identity.users (id, email, display_name, is_anonymous)
values ($1::uuid, 'photo772@example.test', 'Photo Tester', false)`, ownerID); err != nil {
		t.Fatal(err)
	}

	store := &fakeDurableJobsFileStore{durable: true}
	repo := NewRepository(database.NewDB(pool))
	repo.SetFileStore(store)

	photo1 := []byte("webp-applicant-photo-v1")
	if err := repo.PutApplicantPhoto(ctx, ownerID, "image/webp", photo1); err != nil {
		t.Fatalf("PutApplicantPhoto #1: %v", err)
	}

	var (
		dbBytes []byte
		key1    string
		size1   int
	)
	if err := pool.QueryRow(ctx, `
select bytes, coalesce(storage_key, ''), coalesce(byte_size, 0)
from jobs.jobtrace_applicant_photos
where profile_id = $1::uuid`, ownerID).Scan(&dbBytes, &key1, &size1); err != nil {
		t.Fatal(err)
	}
	if dbBytes != nil {
		t.Fatalf("expected NULL bytes in Postgres when durable bucket is enabled, got %d bytes", len(dbBytes))
	}
	if key1 == "" || size1 != len(photo1) {
		t.Fatalf("metadata = (key=%q, size=%d), want non-empty key and size=%d", key1, size1, len(photo1))
	}

	ct, got, found, err := repo.GetApplicantPhoto(ctx, ownerID)
	if err != nil || !found || ct != "image/webp" || !bytes.Equal(got, photo1) {
		t.Fatalf("GetApplicantPhoto #1 = (%q, %q, %v, %v)", ct, got, found, err)
	}

	// Replacing photo must delete the previous bucket object.
	photo2 := []byte("png-applicant-photo-v2-longer")
	if err := repo.PutApplicantPhoto(ctx, ownerID, "image/png", photo2); err != nil {
		t.Fatalf("PutApplicantPhoto #2: %v", err)
	}
	if _, stillOld := store.objects[key1]; stillOld {
		t.Fatalf("expected replaced bucket object %q to be deleted", key1)
	}

	var key2 string
	if err := pool.QueryRow(ctx, `select storage_key from jobs.jobtrace_applicant_photos where profile_id = $1::uuid`, ownerID).Scan(&key2); err != nil {
		t.Fatal(err)
	}
	ct, got, found, err = repo.GetApplicantPhoto(ctx, ownerID)
	if err != nil || !found || ct != "image/png" || !bytes.Equal(got, photo2) {
		t.Fatalf("GetApplicantPhoto #2 = (%q, %q, %v, %v)", ct, got, found, err)
	}

	// DeleteApplicantPhoto must remove both DB row and bucket object.
	if err := repo.DeleteApplicantPhoto(ctx, ownerID); err != nil {
		t.Fatalf("DeleteApplicantPhoto: %v", err)
	}
	if _, stillNew := store.objects[key2]; stillNew {
		t.Fatalf("expected bucket object %q to be deleted on DeleteApplicantPhoto", key2)
	}
}
