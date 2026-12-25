package resume

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const variantOwnerID = "30000000-0000-4000-8000-000000000415"

// Hand-saved versions stop at the cap while AI Apply's per-job tailoring
// keeps working, and every text field is clamped before it is stored.
func TestResumeVariantCapAndClampedFields(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, variantOwnerID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, variantOwnerID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Variants', false)`, variantOwnerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[],"experience":[]}`)
	res, err := repo.CreateResume(ctx, variantOwnerID, "Variants", "v.txt", "text/plain", []byte("v"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}
	long := strings.Repeat("é", 1000)
	first, err := repo.CreateResumeVariant(ctx, res.ID, variantOwnerID, long, long, long, "rules", mapping,
		VariantJob{Title: long, Company: long})
	if err != nil || first == nil {
		t.Fatalf("first variant: %v", err)
	}
	if utf8.RuneCountInString(first.Label) != maxVariantLabelRunes ||
		utf8.RuneCountInString(first.Focus) != maxVariantTextRunes ||
		utf8.RuneCountInString(first.TargetRole) != maxVariantTextRunes {
		t.Fatalf("stored label/focus/role not clamped: %d/%d/%d runes",
			utf8.RuneCountInString(first.Label), utf8.RuneCountInString(first.Focus), utf8.RuneCountInString(first.TargetRole))
	}
	for i := 1; i < maxSavedVariantsPerResume; i++ {
		if _, err := repo.CreateResumeVariant(ctx, res.ID, variantOwnerID, "v", "", "", "rules", mapping, VariantJob{}); err != nil {
			t.Fatalf("variant %d: %v", i, err)
		}
	}
	if _, err := repo.CreateResumeVariant(ctx, res.ID, variantOwnerID, "one more", "", "", "rules", mapping, VariantJob{}); !errors.Is(err, ErrVariantLimit) {
		t.Fatalf("variant past the cap: err=%v, want ErrVariantLimit", err)
	}
	if id, err := repo.CreateResumeVariantForJob(ctx, res.ID, variantOwnerID, "AI Apply", "", "", "rules", mapping, "", "Role", "Co"); err != nil || id == "" {
		t.Fatalf("AI Apply tailoring past the cap: id=%q err=%v", id, err)
	}
}
