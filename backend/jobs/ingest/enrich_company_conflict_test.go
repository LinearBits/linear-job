package ingest

import (
	"context"
	"reflect"
	"testing"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestCompanyEnrichmentPersistenceIntegration(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	makeCompany := func(slug, domain string) postgres.Company {
		t.Helper()
		co, err := db.Q.InsertCompany(ctx, postgres.InsertCompanyParams{Slug: slug, Name: slug, NormalizedName: slug, Domain: domain})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = pool.Exec(context.Background(), `delete from linear_job.companies where id=$1`, co.ID) })
		return co
	}
	t.Run("conflict preserves identity and audits metadata", func(t *testing.T) {
		owner := makeCompany("review-domain-owner", "taken.review.example")
		before := makeCompany("review-domain-candidate", "")
		draft := draftFromCompany(before)
		draft.setField("domain", owner.Domain.String, "domain", 90)
		draft.setField("website_url", "https://taken.review.example", "domain", 70)
		draft.setField("industry", "Software", "domain", 70)
		if err := persistCompanyDraft(ctx, db, before, draft, "domain"); err != nil {
			t.Fatal(err)
		}
		after, err := db.Q.GetCompanyByID(ctx, before.ID)
		if err != nil {
			t.Fatal(err)
		}
		if after.Domain.Valid || after.WebsiteUrl != "" || after.Industry != "Software" || after.Revision != before.Revision+1 {
			t.Fatalf("incorrect persisted recovery: %+v", after)
		}
		var revisions, events int
		if err := pool.QueryRow(ctx, `select (select count(*) from linear_job.company_revisions where company_id=$1), (select count(*) from linear_job.company_events where company_id=$1)`, before.ID).Scan(&revisions, &events); err != nil {
			t.Fatal(err)
		}
		if revisions != 1 || events != 1 {
			t.Fatalf("revisions=%d events=%d", revisions, events)
		}
	})
	t.Run("identifier failure rolls back company", func(t *testing.T) {
		before := makeCompany("review-domain-rollback", "")
		_, err := pool.Exec(ctx, `alter table linear_job.company_identifiers add constraint review_reject_domain check (value <> 'rollback.review.example')`)
		if err != nil {
			t.Fatal(err)
		}
		defer pool.Exec(ctx, `alter table linear_job.company_identifiers drop constraint review_reject_domain`)
		draft := draftFromCompany(before)
		draft.setField("domain", "rollback.review.example", "domain", 90)
		draft.setField("industry", "Software", "domain", 70)
		if err := persistCompanyDraft(ctx, db, before, draft, "domain"); err == nil {
			t.Fatal("expected identifier failure")
		}
		after, err := db.Q.GetCompanyByID(ctx, before.ID)
		if err != nil {
			t.Fatal(err)
		}
		if after.Domain.Valid || after.Industry != before.Industry || after.Revision != before.Revision {
			t.Fatalf("partial company update survived: domain=%v industry=%q revision=%d", after.Domain, after.Industry, after.Revision)
		}
	})
	t.Run("audit failure rolls back identity", func(t *testing.T) {
		before := makeCompany("review-audit-rollback", "")
		_, err := pool.Exec(ctx, `alter table linear_job.company_revisions add constraint review_reject_revision check (source <> 'review-reject')`)
		if err != nil {
			t.Fatal(err)
		}
		defer pool.Exec(ctx, `alter table linear_job.company_revisions drop constraint review_reject_revision`)
		draft := draftFromCompany(before)
		draft.setField("domain", "audit.review.example", "domain", 90)
		if err := persistCompanyDraft(ctx, db, before, draft, "review-reject"); err == nil {
			t.Fatal("expected revision failure")
		}
		after, err := db.Q.GetCompanyByID(ctx, before.ID)
		if err != nil {
			t.Fatal(err)
		}
		var identifiers int
		if err := pool.QueryRow(ctx, `select count(*) from linear_job.company_identifiers where company_id=$1`, before.ID).Scan(&identifiers); err != nil {
			t.Fatal(err)
		}
		if after.Domain.Valid || after.Revision != before.Revision || identifiers != 0 {
			t.Fatalf("partial identity survived audit failure: domain=%v revision=%d identifiers=%d", after.Domain, after.Revision, identifiers)
		}
	})
}

func TestDomainConflictKeepsOriginalIdentityAndUnrelatedEnrichment(t *testing.T) {
	before := postgres.Company{Domain: pgtype.Text{String: "original.example", Valid: true}, WebsiteUrl: "https://original.example", FieldSources: []byte(`{"domain":{"source":"manual","confidence":60}}`)}
	draft := draftFromCompany(before)
	draft.setField("domain", "taken.example", "wikidata", 85)
	draft.setField("website_url", "https://taken.example", "wikidata", 85)
	draft.setField("industry", "Software", "wikidata", 75)
	if !discardConflictingDomain(before, draft) {
		t.Fatal("conflicting domain was not discarded")
	}
	if draft.Domain != "original.example" || draft.WebsiteURL != before.WebsiteUrl || draft.Industry != "Software" {
		t.Fatalf("incorrect recovery: %+v", draft)
	}
	if !reflect.DeepEqual(draft.Changed, []string{"industry"}) || draft.Sources["domain"].Source != "manual" {
		t.Fatalf("incorrect provenance: %+v", draft)
	}
	if _, ok := draft.Sources["website_url"]; ok || discardConflictingDomain(before, draft) {
		t.Fatal("conflicting provenance retained or unbounded retry allowed")
	}
}

func TestDomainOnlyConflictDoesNotClaimEnrichment(t *testing.T) {
	before := postgres.Company{}
	draft := draftFromCompany(before)
	draft.setField("domain", "taken.example", "domain", 90)
	draft.setField("website_url", "https://taken.example", "domain", 70)
	if !discardConflictingDomain(before, draft) || draft.Domain != "" || draft.WebsiteURL != "" || len(draft.Changed) != 0 || len(draft.Sources) != 0 {
		t.Fatalf("incorrect empty identity recovery: %+v", draft)
	}
}
