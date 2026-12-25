package resume

import (
	"context"
	"encoding/json"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestListResumeVariantsForResumesHandlesEmptyAndMalformedIDs(t *testing.T) {
	t.Parallel()
	repo := NewRepository(nil)
	owner := "00000000-0000-4000-8000-000000000001"

	got, err := repo.ListResumeVariantsForResumes(context.Background(), owner, nil)
	if err != nil || len(got) != 0 {
		t.Fatalf("empty resumeIDs: got (%v, %v), want empty map", got, err)
	}

	got, err = repo.ListResumeVariantsForResumes(context.Background(), owner, []string{"local-draft-1", "not-a-uuid"})
	if err != nil || len(got) != 0 {
		t.Fatalf("malformed resumeIDs: got (%v, %v), want empty map", got, err)
	}

	if _, err := repo.ListResumeVariantsForResumes(context.Background(), "bad-owner", []string{owner}); err == nil {
		t.Fatal("expected error for invalid owner UUID")
	}
	if _, _, _, _, err := repo.ListResumeMappingsForOwner(context.Background(), "bad-owner"); err == nil {
		t.Fatal("expected error for invalid owner UUID in ListResumeMappingsForOwner")
	}
}

func TestExtensionResumeCatalogAndBatchMappingsIntegration(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	const ownerID = "30000000-0000-4000-8000-000000000432"
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, ownerID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, ownerID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Batch Catalog', false)`, ownerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	m1 := json.RawMessage(`{"summary":"Go distributed systems","skills":[{"name":"Go"}]}`)
	m2 := json.RawMessage(`{"summary":"React frontend","skills":[{"name":"React"}]}`)

	r1, err := repo.CreateResume(ctx, ownerID, "Go CV", "go.pdf", "application/pdf", []byte("%PDF-1.4"), "Go", m1, false)
	if err != nil || r1 == nil {
		t.Fatalf("create r1: %v", err)
	}
	r2, err := repo.CreateResume(ctx, ownerID, "React CV", "react.pdf", "application/pdf", []byte("%PDF-1.4"), "React", m2, false)
	if err != nil || r2 == nil {
		t.Fatalf("create r2: %v", err)
	}
	v1, err := repo.CreateResumeVariant(ctx, r1.ID, ownerID, "Go Infra", "Infra", "Staff Backend", "rules", m1, VariantJob{Title: "Staff Go", Company: "Acme"})
	if err != nil || v1 == nil {
		t.Fatalf("create v1: %v", err)
	}

	byResume, err := repo.ListResumeVariantsForResumes(ctx, ownerID, []string{r1.ID, r2.ID})
	if err != nil {
		t.Fatalf("ListResumeVariantsForResumes: %v", err)
	}
	if len(byResume[r1.ID]) != 1 || byResume[r1.ID][0].ID != v1.ID || len(byResume[r2.ID]) != 0 {
		t.Fatalf("unexpected grouped variants: %+v", byResume)
	}

	catalogRaw, err := repo.ExtensionResumeCatalog(ctx, ownerID)
	if err != nil {
		t.Fatalf("ExtensionResumeCatalog: %v", err)
	}
	var items []extensionResumeItem
	if err := json.Unmarshal(catalogRaw, &items); err != nil || len(items) != 2 {
		t.Fatalf("unmarshal catalog: err=%v items=%+v", err, items)
	}

	ids, titles, filenames, mappings, err := repo.ListResumeMappingsForOwner(ctx, ownerID)
	if err != nil {
		t.Fatalf("ListResumeMappingsForOwner: %v", err)
	}
	if len(ids) != 2 || len(titles) != 2 || len(filenames) != 2 || len(mappings) != 2 {
		t.Fatalf("unexpected batch lengths: ids=%d titles=%d files=%d mappings=%d", len(ids), len(titles), len(filenames), len(mappings))
	}
}
