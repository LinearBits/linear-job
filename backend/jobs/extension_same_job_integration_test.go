//go:build integration

package jobs

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
)

const (
	statusPath = "/api/extension/v1/applications/status"
	byURLPath  = "/api/extension/v1/applications/by-url"
	batchPath  = "/api/extension/v1/applications/batch-status"
)

func sameJobTestSession(t *testing.T) (*Repository, *Handler, string, string) {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	token := "ljx_same-" + uuid.NewString()
	if _, err := repo.CreateExtensionDevice(context.Background(), profileID, "Same job", extensionTokenHash(token), token[:12], legacyExtensionScopes, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	return repo, newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil), profileID, token
}

func countApplications(t *testing.T, repo *Repository, profileID string) int {
	t.Helper()
	var count int
	if err := repo.db.Pool().QueryRow(context.Background(), `select count(*) from jobs.jobtrace_applications where profile_id = $1::uuid`, profileID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func applicationIDOf(body map[string]any) string {
	application, _ := body["application"].(map[string]any)
	if application == nil {
		if fields, ok := body["fields"].(map[string]any); ok {
			application, _ = fields["application"].(map[string]any)
		}
	}
	id, _ := application["id"].(string)
	return id
}

func problemFieldBool(body map[string]any, key string) (bool, bool) {
	fields, ok := body["fields"].(map[string]any)
	if !ok {
		return false, false
	}
	v, ok := fields[key].(bool)
	return v, ok
}

// The same job on Indeed, LinkedIn and the employer's site is one application.
func TestSameJobAcrossWebsitesIsOneApplicationPostgres(t *testing.T) {
	repo, h, profileID, token := sameJobTestSession(t)
	employer := "Acme " + uuid.NewString()[:8]

	code, saved := syncTestCall(t, h, http.MethodPut, byURLPath, token, map[string]any{
		"url": "https://www.indeed.com/viewjob?jk=abc123", "ats": "indeed", "externalJobId": "abc123",
		"title": "Senior Software Engineer", "company": employer, "location": "Austin, TX",
		"notes": "Referred by Sam", "status": "applied",
	})
	if code != http.StatusOK || saved["created"] != true {
		t.Fatalf("first save: %d %v", code, saved)
	}
	id := applicationIDOf(saved)

	onSite := map[string]any{
		"url": "https://careers.acme.example/openings/42", "title": "Sr. Software Engineer - Austin, TX",
		"company": employer + ", Inc.", "location": "Austin, Texas, United States",
	}
	code, status := syncTestCall(t, h, http.MethodPost, statusPath, token, onSite)
	if code != http.StatusOK || status["tracked"] != true || status["matchedBy"] != matchedBySameJob || status["status"] != "applied" || applicationIDOf(status) != id {
		t.Fatalf("status on the employer site: %d %v", code, status)
	}

	onSite["notes"], onSite["status"] = "", "saved"
	onSite["description"] = "Build the platform."
	code, again := syncTestCall(t, h, http.MethodPut, byURLPath, token, onSite)
	if code != http.StatusOK || again["created"] != false || applicationIDOf(again) != id || again["status"] != "applied" {
		t.Fatalf("save from the employer site: %d %v", code, again)
	}
	if count := countApplications(t, repo, profileID); count != 1 {
		t.Fatalf("applications = %d, want 1", count)
	}
	app, err := repo.GetApplication(context.Background(), id, profileID)
	if err != nil || app == nil {
		t.Fatal(err)
	}
	if app.SourceURL != "https://indeed.com/viewjob?jk=abc123" || app.Notes != "Referred by Sam" || app.JobTitle != "Senior Software Engineer" || app.CapturedDescription != "Build the platform." {
		t.Fatalf("first website should stay the source: %+v", app)
	}
	if len(app.SeenOn) != 1 || app.SeenOn[0].Site != "careers.acme.example" || app.SeenOn[0].FirstSeenAt.IsZero() {
		t.Fatalf("seenOn = %+v", app.SeenOn)
	}

	// The second visit matches the page itself, even with nothing read off it.
	code, status = syncTestCall(t, h, http.MethodPost, statusPath, token, map[string]any{"url": "https://careers.acme.example/openings/42"})
	if code != http.StatusOK || status["matchedBy"] != matchedBySeenOn || applicationIDOf(status) != id {
		t.Fatalf("second visit: %d %v", code, status)
	}

	code, batch := syncTestCall(t, h, http.MethodPost, batchPath, token, map[string]any{"items": []map[string]any{
		{"key": "card", "url": "https://www.linkedin.com/jobs/view/777", "title": "Senior Software Engineer", "company": employer, "location": "Austin, TX (On-site)"},
		{"key": "seen", "url": "https://careers.acme.example/openings/42"},
		{"key": "other", "url": "https://www.linkedin.com/jobs/view/778", "title": "Staff Software Engineer", "company": employer, "location": "Austin, TX"},
	}})
	matches, _ := batch["matches"].(map[string]any)
	card, _ := matches["card"].(map[string]any)
	if code != http.StatusOK || card["applicationId"] != id || card["sameJob"] != true || matches["seen"] == nil || matches["other"] != nil {
		t.Fatalf("search cards: %d %v", code, batch)
	}

	// Found on LinkedIn too, then opened again inside LinkedIn's search results.
	onLinkedIn := map[string]any{
		"url": "https://www.linkedin.com/jobs/view/777", "ats": "linkedin", "externalJobId": "777",
		"title": "Senior Software Engineer", "company": employer, "location": "Austin, TX", "status": "saved",
	}
	if code, joined := syncTestCall(t, h, http.MethodPut, byURLPath, token, onLinkedIn); code != http.StatusOK || applicationIDOf(joined) != id {
		t.Fatalf("save from LinkedIn: %d %v", code, joined)
	}
	delete(onLinkedIn, "status")
	onLinkedIn["url"] = "https://www.linkedin.com/jobs/search/?currentJobId=777&keywords=go"
	if code, status = syncTestCall(t, h, http.MethodPost, statusPath, token, onLinkedIn); code != http.StatusOK || applicationIDOf(status) != id {
		t.Fatalf("the same ad in search results: %d %v", code, status)
	}
	onLinkedIn["url"], onLinkedIn["externalJobId"] = "https://www.linkedin.com/jobs/search/?currentJobId=778", "778"
	if code, status = syncTestCall(t, h, http.MethodPost, statusPath, token, onLinkedIn); code != http.StatusOK || status["tracked"] != false || status["possibleDuplicate"] == nil {
		t.Fatalf("another ad on the same site: %d %v", code, status)
	}
}

func TestPossibleDuplicateAsksPostgres(t *testing.T) {
	repo, h, profileID, token := sameJobTestSession(t)
	employer := "Globex " + uuid.NewString()[:8]
	posting := func(url string) map[string]any {
		return map[string]any{"url": url, "title": "Data Analyst", "company": employer, "location": "Chicago, IL"}
	}
	code, first := syncTestCall(t, h, http.MethodPut, byURLPath, token, posting("https://jobs.globex.example/roles/1"))
	if code != http.StatusOK {
		t.Fatalf("first save: %d %v", code, first)
	}

	code, status := syncTestCall(t, h, http.MethodPost, statusPath, token, posting("https://jobs.globex.example/roles/2"))
	possible, _ := status["possibleDuplicate"].(map[string]any)
	if code != http.StatusOK || status["tracked"] != false || possible["applicationId"] != applicationIDOf(first) || possible["reason"] != duplicateAnotherPosting {
		t.Fatalf("second opening: %d %v", code, status)
	}

	separate := posting("https://www.ziprecruiter.com/jobs/globex-1")
	separate["separate"] = true
	code, kept := syncTestCall(t, h, http.MethodPut, byURLPath, token, separate)
	if code != http.StatusOK || kept["created"] != true || countApplications(t, repo, profileID) != 2 {
		t.Fatalf("save as a separate job: %d %v", code, kept)
	}
	code, status = syncTestCall(t, h, http.MethodPost, statusPath, token, separate)
	if code != http.StatusOK || applicationIDOf(status) != applicationIDOf(kept) {
		t.Fatalf("separate job answers its own page: %d %v", code, status)
	}
}

// Another member's saved job never answers a lookup.
func TestSameJobStaysWithinTheProfilePostgres(t *testing.T) {
	_, h, _, token := sameJobTestSession(t)
	repo2, _, otherID, otherToken := sameJobTestSession(t)
	employer := "Initech " + uuid.NewString()[:8]
	job := map[string]any{"url": "https://jobs.initech.example/1", "title": "Designer", "company": employer, "location": "Remote"}
	if code, body := syncTestCall(t, h, http.MethodPut, byURLPath, token, job); code != http.StatusOK {
		t.Fatalf("save: %d %v", code, body)
	}
	job["url"] = "https://indeed.com/viewjob?jk=initech"
	code, status := syncTestCall(t, h, http.MethodPost, statusPath, otherToken, job)
	if code != http.StatusOK || status["tracked"] != false || status["possibleDuplicate"] != nil {
		t.Fatalf("other member: %d %v", code, status)
	}
	if countApplications(t, repo2, otherID) != 0 {
		t.Fatal("a lookup must not save")
	}
}

func TestFindSavedSameJobForCatalogJobPostgres(t *testing.T) {
	repo, h, profileID, token := sameJobTestSession(t)
	ctx := context.Background()
	employer := "Hooli " + uuid.NewString()[:8]
	code, saved := syncTestCall(t, h, http.MethodPut, byURLPath, token, map[string]any{
		"url": "https://www.glassdoor.com/job/hooli-1", "title": "Product Manager", "company": employer, "location": "Seattle, WA",
	})
	if code != http.StatusOK {
		t.Fatalf("save: %d %v", code, saved)
	}
	var companyID, jobID string
	if err := repo.db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_companies (name, slug, ats_provider, board_token) values ($1, $2, 'greenhouse', $2) returning id::text`, employer, "hooli-"+uuid.NewString()[:8]).Scan(&companyID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = repo.db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_companies where id = $1::uuid`, companyID)
	})
	if err := repo.db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_jobs (company_id, external_id, title, location, apply_url, content_hash) values ($1::uuid, 'pm-1', 'Product Manager', 'Seattle, WA', 'https://boards.greenhouse.io/hooli/jobs/1', 'h') returning id::text`, companyID).Scan(&jobID); err != nil {
		t.Fatal(err)
	}
	found, err := repo.FindSavedSameJob(ctx, profileID, jobID)
	if err != nil || found != applicationIDOf(saved) {
		t.Fatalf("FindSavedSameJob = %q, %v; want %q", found, err, applicationIDOf(saved))
	}
	app, _ := repo.GetApplication(ctx, found, profileID)
	if len(app.SeenOn) != 1 || app.SeenOn[0].Site != "boards.greenhouse.io" {
		t.Fatalf("seenOn = %+v", app.SeenOn)
	}
}

func TestAttachAndUndoCapturePostgres(t *testing.T) {
	repo, h, profileID, token := sameJobTestSession(t)
	employer := "Umbrella " + uuid.NewString()[:8]
	code, first := syncTestCall(t, h, http.MethodPut, byURLPath, token, map[string]any{
		"url": "https://jobs.umbrella.example/1", "title": "Chemist", "company": employer, "location": "Remote",
	})
	if code != http.StatusOK {
		t.Fatalf("save: %d %v", code, first)
	}
	id := applicationIDOf(first)

	// "Same job": the person joins an unsure match to the saved application.
	code, joined := syncTestCall(t, h, http.MethodPut, byURLPath, token, map[string]any{
		"url": "https://jobs.umbrella.example/2", "title": "Chemist II", "company": employer, "applicationId": id,
	})
	if code != http.StatusOK || applicationIDOf(joined) != id || countApplications(t, repo, profileID) != 1 {
		t.Fatalf("join: %d %v", code, joined)
	}
	app, _ := repo.GetApplication(context.Background(), id, profileID)
	if app.SourceURL != "https://jobs.umbrella.example/1" || len(app.SeenOn) != 1 || app.SeenOn[0].URL != "https://jobs.umbrella.example/2" {
		t.Fatalf("joined application = %+v", app)
	}

	path := "/api/extension/v1/applications/" + id
	if code, body := syncTestCall(t, h, http.MethodPatch, path, token, map[string]any{"notes": "Keep"}); code != http.StatusOK {
		t.Fatalf("notes: %d %v", code, body)
	}
	if code, body := syncTestCall(t, h, http.MethodPatch, path, token, map[string]any{"undoCapture": true}); code != http.StatusConflict {
		t.Fatalf("undo must keep a job with notes: %d %v", code, body)
	}
	if code, body := syncTestCall(t, h, http.MethodPatch, path, token, map[string]any{"notes": ""}); code != http.StatusOK {
		t.Fatalf("clear notes: %d %v", code, body)
	}
	if code, body := syncTestCall(t, h, http.MethodPatch, path, token, map[string]any{"undoCapture": true}); code != http.StatusOK || body["removed"] != true {
		t.Fatalf("undo: %d %v", code, body)
	}
	if countApplications(t, repo, profileID) != 0 {
		t.Fatal("undo left the application")
	}
}

// Undo only takes back an untouched job Job Companion itself added.
func TestUndoCaptureKeepsThePersonsOwnRecordsPostgres(t *testing.T) {
	repo, h, profileID, token := sameJobTestSession(t)
	undo := func(id string) int {
		t.Helper()
		code, _ := syncTestCall(t, h, http.MethodPatch, "/api/extension/v1/applications/"+id, token, map[string]any{"undoCapture": true})
		return code
	}
	member := proProfile()
	member.ID = profileID
	web := newTestHandler(repo, fakeAuth{p: member}, nil, nil, nil, nil)
	code, typed := syncTestCall(t, web, http.MethodPost, "/api/jobs/applications/manual", "", map[string]any{"title": "Editor", "company": "Typed " + uuid.NewString()[:8]})
	if code != http.StatusCreated {
		t.Fatalf("typed job: %d %v", code, typed)
	}
	if code := undo(applicationIDOf(typed)); code != http.StatusConflict {
		t.Fatalf("undo of a job typed in by hand: %d", code)
	}
	for name, change := range map[string]string{
		"tags": `tags = array['remote']`, "a follow-up date": `next_follow_up_at = now()`, "a priority": `priority = 'high'`,
		"notes": `notes = 'Call Sam'`, "a stage": `status = 'applied'`, "age": `created_at = now() - interval '1 hour'`,
	} {
		_, saved := syncTestCall(t, h, http.MethodPut, byURLPath, token, map[string]any{
			"url": "https://jobs.example.test/" + uuid.NewString(), "title": "Editor", "company": "Undo " + uuid.NewString()[:8],
		})
		id := applicationIDOf(saved)
		if _, err := repo.db.Pool().Exec(context.Background(), `update jobs.jobtrace_applications set `+change+` where id = $1::uuid`, id); err != nil {
			t.Fatal(err)
		}
		if code := undo(id); code != http.StatusConflict {
			t.Errorf("undo of a job with %s: %d", name, code)
		}
	}
	if code := undo(uuid.NewString()); code != http.StatusNotFound {
		t.Fatalf("undo of an unknown job: %d", code)
	}
	if count := countApplications(t, repo, profileID); count != 7 {
		t.Fatalf("applications = %d, want 7", count)
	}
}

// Joining a page keeps what the person already has, link or no link.
func TestJoinKeepsSavedDetailsPostgres(t *testing.T) {
	repo, h, profileID, token := sameJobTestSession(t)
	ctx := context.Background()
	employer := "Initrode " + uuid.NewString()[:8]
	member := proProfile()
	member.ID = profileID
	web := newTestHandler(repo, fakeAuth{p: member}, nil, nil, nil, nil)
	_, typed := syncTestCall(t, web, http.MethodPost, "/api/jobs/applications/manual", "", map[string]any{
		"title": "Data Engineer", "company": employer, "location": "Austin, TX", "notes": "Referred by Sam",
	})
	id := applicationIDOf(typed)
	page := map[string]any{
		"url": "https://www.linkedin.com/jobs/search/?currentJobId=777&keywords=data", "ats": "linkedin", "externalJobId": "777",
		"title": "Data Engineer II", "company": employer + " Holdings", "location": "Remote", "notes": "from the page", "applicationId": id,
	}
	if code, joined := syncTestCall(t, h, http.MethodPut, byURLPath, token, page); code != http.StatusOK || applicationIDOf(joined) != id {
		t.Fatalf("join: %d %v", code, joined)
	}
	app, err := repo.GetApplication(ctx, id, profileID)
	if err != nil || app == nil {
		t.Fatal(err)
	}
	if app.Notes != "Referred by Sam" || app.JobTitle != "Data Engineer" || app.JobCompany != employer || app.SourceURL != "https://linkedin.com/jobs/view/777" || len(app.SeenOn) != 0 {
		t.Fatalf("a job without a link takes the page as its source and keeps its details: %+v", app)
	}
	var location string
	if err := repo.db.Pool().QueryRow(ctx, `select capture_payload->>'location' from jobs.jobtrace_applications where id = $1::uuid`, id).Scan(&location); err != nil || location != "Austin, TX" {
		t.Fatalf("location = %q, %v", location, err)
	}
	// The ad's own page and any other search that shows it are the same link now.
	for _, link := range []string{"https://www.linkedin.com/jobs/view/777", "https://www.linkedin.com/jobs/collections/top/?currentJobId=777"} {
		if code, status := syncTestCall(t, h, http.MethodPost, statusPath, token, map[string]any{"url": link}); code != http.StatusOK || applicationIDOf(status) != id {
			t.Fatalf("%s: %d %v", link, code, status)
		}
	}
	// The same link is never added twice, not even as a separate opening.
	code, refused := syncTestCall(t, web, http.MethodPost, "/api/jobs/applications/manual", "", map[string]any{
		"title": "Other", "company": "Other", "url": "https://www.linkedin.com/jobs/view/777", "separate": true,
	})
	if canAdd, _ := problemFieldBool(refused, "canAddSeparately"); code != http.StatusConflict || canAdd || applicationIDOf(refused) != id {
		t.Fatalf("the same link as a separate opening: %d %v", code, refused)
	}
}

// A job typed in by hand answers with the one already saved; a separate opening
// is added only when the person says so.
func TestManualAddOfSavedJobPostgres(t *testing.T) {
	repo, h, profileID, token := sameJobTestSession(t)
	employer := "Acme " + uuid.NewString()[:8]
	posting := "https://www.linkedin.com/jobs/view/777"
	_, saved := syncTestCall(t, h, http.MethodPut, byURLPath, token, map[string]any{
		"url": posting, "ats": "linkedin", "externalJobId": "777",
		"title": "Data Engineer", "company": employer, "location": "Remote", "status": "applied",
	})
	id := applicationIDOf(saved)

	const manualPath = "/api/jobs/applications/manual"
	member := proProfile()
	member.ID = profileID
	web := newTestHandler(repo, fakeAuth{p: member}, nil, nil, nil, nil)
	typed := map[string]any{"title": "Data Engineer", "company": employer + " LLC", "location": "Remote"}
	code, refused := syncTestCall(t, web, http.MethodPost, manualPath, "", typed)
	if canAdd, _ := problemFieldBool(refused, "canAddSeparately"); code != http.StatusConflict || refused["code"] != "already_tracked" || !canAdd || applicationIDOf(refused) != id {
		t.Fatalf("typed again: %d %v", code, refused)
	}
	code, refused = syncTestCall(t, web, http.MethodPost, manualPath, "", map[string]any{"title": "DE", "company": "Other", "url": posting})
	if canAdd, _ := problemFieldBool(refused, "canAddSeparately"); code != http.StatusConflict || canAdd || applicationIDOf(refused) != id {
		t.Fatalf("same link: %d %v", code, refused)
	}
	if count := countApplications(t, repo, profileID); count != 1 {
		t.Fatalf("applications = %d, want 1", count)
	}
	typed["separate"] = true
	if code, added := syncTestCall(t, web, http.MethodPost, manualPath, "", typed); code != http.StatusCreated || applicationIDOf(added) == id {
		t.Fatalf("separate opening: %d %v", code, added)
	}
}
