//go:build integration

package resume

import (
	"context"
	"encoding/json"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const proposalOwnerID = "30000000-0000-4000-8000-000000000429"

// The proposal SQL is plain pgx, so only a real database proves the column,
// its check constraint and the version/status guards.
func TestResumeParseProposalRoundTrip(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, proposalOwnerID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1`, proposalOwnerID)
	}
	cleanup()
	t.Cleanup(cleanup)
	if _, err := pool.Exec(ctx, `
		insert into identity.users (id, email, display_name, is_anonymous)
		values ($1::uuid, $1::text || '@example.test', 'Proposal', false)`, proposalOwnerID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(database.NewDB(pool))
	draft := json.RawMessage(`{"contact":{"name":"Jane Doe"},"summary":"Draft"}`)
	res, err := repo.CreateResumeUpload(ctx, proposalOwnerID, "CV", "cv.txt", "text/plain", []byte("Jane Doe"),
		"Jane Doe", draft, false, "processing", "basic", "", nil, BuildResumeChunks(draft, "Jane Doe"))
	if err != nil || res == nil {
		t.Fatalf("create: %v", err)
	}

	reading := json.RawMessage(`{"contact":{"name":"Jane Doe"},"summary":"Platform engineer"}`)
	proposal := &ResumeParseProposal{Mapping: reading, ParseMode: "python", BasedOnVersion: res.MappingVersion,
		Diagnostics: &ResumeParseDiagnostics{ParserID: "unified-v1", Diagnostics: ParseDiagnostics{
			Ungrounded: []UngroundedLine{{Path: "summary", Text: "Platform engineer"}},
		}}}
	// A save while the file is read moves the version and keeps "processing";
	// the reading still lands.
	edited := json.RawMessage(`{"contact":{"name":"Jane Doe"},"summary":"Edited while reading"}`)
	saved, ok, err := repo.UpdateResume(ctx, res.ID, proposalOwnerID, nil, edited, nil, nil)
	if err != nil || !ok || saved.ParseStatus != "processing" || saved.MappingVersion != res.MappingVersion+1 {
		t.Fatalf("save during reading: %+v ok=%v err=%v", saved, ok, err)
	}
	draft = edited
	res = saved
	proposed, ok, err := repo.ProposeResumeParse(ctx, res.ID, proposalOwnerID, "Jane Doe\nPlatform engineer", "ready", "", proposal)
	if err != nil || !ok {
		t.Fatalf("propose: ok=%v err=%v", ok, err)
	}
	if proposed.MappingVersion != res.MappingVersion || proposed.ParseStatus != "ready" || !sameResumeContent(proposed.Mapping, draft) {
		t.Fatalf("propose changed the résumé: %+v", proposed)
	}
	if proposed.ParseProposal == nil || len(proposed.ParseProposal.Diagnostics.Diagnostics.Ungrounded) != 1 {
		t.Fatalf("proposal not stored: %+v", proposed.ParseProposal)
	}
	summaries, err := repo.ListResumes(ctx, proposalOwnerID)
	if err != nil || len(summaries) != 1 || !summaries[0].HasParseProposal {
		t.Fatalf("list badge: %+v err=%v", summaries, err)
	}
	public, err := repo.GetResume(ctx, res.ID)
	if err != nil || public == nil || public.ParseProposal == nil {
		t.Fatalf("GetResume lost the proposal: %+v err=%v", public, err)
	}

	if _, ok, err := repo.AcceptResumeParseProposal(ctx, res.ID, proposalOwnerID, res.MappingVersion+5, "", reading, "python", proposal.Diagnostics); err != nil || ok {
		t.Fatalf("stale accept applied: ok=%v err=%v", ok, err)
	}
	countSnapshots := func() int {
		var n int
		if err := pool.QueryRow(ctx, `select count(*)::int from jobs.resume_snapshots
			where resume_id = $1::uuid and label = $2`, res.ID, acceptSnapshotLabel).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := countSnapshots(); n != 0 {
		t.Fatalf("a refused accept wrote %d history entries", n)
	}
	if _, ok, err := repo.AcceptResumeParseProposal(ctx, res.ID, proposalOwnerID, res.MappingVersion, "1999-01-01T00:00:00Z", reading, "python", proposal.Diagnostics); err != nil || ok {
		t.Fatalf("accept of another reading applied: ok=%v err=%v", ok, err)
	}
	stored, err := repo.GetResumeForOwner(ctx, res.ID, proposalOwnerID)
	if err != nil || stored.ParseProposal == nil {
		t.Fatalf("stored proposal: %+v err=%v", stored, err)
	}
	reviewed, _ := json.Marshal(stored.ParseProposal.CreatedAt)
	accepted, ok, err := repo.AcceptResumeParseProposal(ctx, res.ID, proposalOwnerID, res.MappingVersion, string(reviewed[1:len(reviewed)-1]), reading, "python", proposal.Diagnostics)
	if err != nil || !ok {
		t.Fatalf("accept: ok=%v err=%v", ok, err)
	}
	if accepted.ParseProposal != nil || accepted.MappingVersion != res.MappingVersion+1 || accepted.ParseMode != "python" || accepted.ChunkCount == 0 {
		t.Fatalf("accepted=%+v", accepted)
	}
	if n := countSnapshots(); n != 1 {
		t.Fatalf("accept wrote %d history entries, want 1", n)
	}
	var summary struct{ Summary string }
	_ = json.Unmarshal(accepted.Mapping, &summary)
	if summary.Summary != "Platform engineer" {
		t.Fatalf("mapping=%s", accepted.Mapping)
	}
	if _, ok, err := repo.AcceptResumeParseProposal(ctx, res.ID, proposalOwnerID, accepted.MappingVersion, "", reading, "python", nil); err != nil || ok {
		t.Fatalf("accept without a proposal applied: ok=%v err=%v", ok, err)
	}

	// Dismiss: a second reading, dropped, leaves the résumé alone.
	if _, err := pool.Exec(ctx, `update jobs.resumes set parse_status = 'processing' where id = $1::uuid`, res.ID); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := repo.ProposeResumeParse(ctx, res.ID, proposalOwnerID, "Jane Doe", "ready", "", proposal); err != nil || !ok {
		t.Fatalf("second propose: ok=%v err=%v", ok, err)
	}
	dismissed, ok, err := repo.DismissResumeParseProposal(ctx, res.ID, proposalOwnerID, "")
	if err != nil || !ok || dismissed.ParseProposal != nil || dismissed.MappingVersion != accepted.MappingVersion {
		t.Fatalf("dismiss: %+v ok=%v err=%v", dismissed, ok, err)
	}
	if _, ok, err := repo.DismissResumeParseProposal(ctx, res.ID, proposalOwnerID, ""); err != nil || ok {
		t.Fatalf("second dismiss: ok=%v err=%v", ok, err)
	}
	// A failed run that lost its version race still leaves "processing".
	if _, err := pool.Exec(ctx, `update jobs.resumes set parse_status = 'processing' where id = $1::uuid`, res.ID); err != nil {
		t.Fatal(err)
	}
	if settled, err := repo.SettleResumeProcessing(ctx, res.ID, proposalOwnerID, "needs_review", "Could not read it"); err != nil || !settled {
		t.Fatalf("settle: %v %v", settled, err)
	}
	after, err := repo.GetResumeForOwner(ctx, res.ID, proposalOwnerID)
	if err != nil || after.ParseStatus != "needs_review" || after.MappingVersion != dismissed.MappingVersion {
		t.Fatalf("settled résumé: %+v err=%v", after, err)
	}
	if _, err := pool.Exec(ctx, `update jobs.resumes set parse_proposal = '[]'::jsonb where id = $1::uuid`, res.ID); err == nil {
		t.Fatal("check constraint accepted a non-object proposal")
	}
}
