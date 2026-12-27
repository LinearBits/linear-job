package jobs

import (
	"testing"
	"time"
)

func sameJobCandidateFor(id, url, title, company, location, status string) sameJobCandidate {
	key := lookupSameJobKey(company, title, location, url)
	return sameJobCandidate{
		record: ExtensionCaptureRecord{ApplicationID: id, SourceURL: url, CanonicalURL: url},
		status: status, title: title, company: company, location: location,
		keys: [2]string{key, key}, sightedURL: []string{url},
		createdAt: time.Now(), updatedAt: time.Now(),
	}
}

func TestMatchSameJob(t *testing.T) {
	now := time.Now()
	indeed := sameJobCandidateFor("indeed", "https://indeed.com/viewjob?jk=1", "Senior Software Engineer", "Acme, Inc.", "Austin, TX", "applied")
	onSite := ExtensionCaptureLookup{CanonicalURL: "https://careers.acme.com/jobs/42", Title: "Sr. Software Engineer", Company: "Acme", Location: "Austin, Texas"}

	same, possible := matchSameJob([]sameJobCandidate{indeed}, onSite, now)
	if same == nil || same.record.ApplicationID != "indeed" || possible != nil {
		t.Fatalf("other website: same=%v possible=%v", same, possible)
	}

	elsewhere := onSite
	elsewhere.Location = "Denver, CO"
	if same, possible = matchSameJob([]sameJobCandidate{indeed}, elsewhere, now); same != nil || possible != nil {
		t.Fatalf("another city: same=%v possible=%v", same, possible)
	}

	unclear := onSite
	unclear.Location = "Remote"
	if same, possible = matchSameJob([]sameJobCandidate{indeed}, unclear, now); same != nil || possible == nil || possible.Reason != duplicateUnclearPlace {
		t.Fatalf("remote against a city: same=%v possible=%+v", same, possible)
	}

	unclear.Location = ""
	if same, _ = matchSameJob([]sameJobCandidate{indeed}, unclear, now); same == nil {
		t.Fatal("no location and one saved copy should match")
	}
	denver := sameJobCandidateFor("denver", "https://linkedin.com/jobs/view/9", "Senior Software Engineer", "Acme", "Denver, CO", "saved")
	if same, possible = matchSameJob([]sameJobCandidate{indeed, denver}, unclear, now); same != nil || possible == nil {
		t.Fatalf("no location and two saved places: same=%v possible=%v", same, possible)
	}

	repost := onSite
	repost.CanonicalURL = "https://indeed.com/viewjob?jk=2"
	if same, possible = matchSameJob([]sameJobCandidate{indeed}, repost, now); same != nil || possible == nil || possible.Reason != duplicateAnotherPosting {
		t.Fatalf("second ad on one site: same=%v possible=%+v", same, possible)
	}
	if possible.Status != "applied" || possible.Site != "indeed.com" {
		t.Fatalf("possible duplicate = %+v", possible)
	}

	old := indeed
	old.updatedAt = now.Add(-sameJobFreshness - time.Hour)
	if same, possible = matchSameJob([]sameJobCandidate{old}, onSite, now); same != nil || possible == nil || possible.Reason != duplicateOlder {
		t.Fatalf("last year's opening: same=%v possible=%+v", same, possible)
	}

	saved := sameJobCandidateFor("saved", "https://glassdoor.com/job/1", "Senior Software Engineer", "Acme", "Austin, TX", "saved")
	if same, _ = matchSameJob([]sameJobCandidate{saved, indeed}, onSite, now); same == nil || same.record.ApplicationID != "indeed" {
		t.Fatalf("applied copy should win over a saved one, got %v", same)
	}

	const zip = "https://www.ziprecruiter.com/c/Acme/Job/Senior-Software-Engineer/-in-Austin,TX"
	bare := sameJobCandidateFor("bare", zip, "Senior Software Engineer", "Acme", "Austin, TX", "saved")
	numbered := onSite
	numbered.CanonicalURL = zip + "?jid=aaa111"
	if same, possible = matchSameJob([]sameJobCandidate{bare}, numbered, now); same == nil || possible != nil {
		t.Fatalf("saved before the posting number was kept: same=%v possible=%+v", same, possible)
	}
	bare.sightedURL = append(bare.sightedURL, zip+"?jid=bbb222")
	if same, possible = matchSameJob([]sameJobCandidate{bare}, numbered, now); same != nil || possible == nil || possible.Reason != duplicateAnotherPosting {
		t.Fatalf("a second ad with its own number: same=%v possible=%+v", same, possible)
	}

	unnamed := onSite
	unnamed.Company = "careers.acme.com"
	if same, possible = matchSameJob([]sameJobCandidate{indeed}, unnamed, now); same != nil || possible != nil {
		t.Fatal("a host name is not an employer")
	}
}

func TestAnotherPostingComparesRequisitions(t *testing.T) {
	c := sameJobCandidateFor("a", "https://boards.greenhouse.io/acme/jobs/1", "Engineer", "Acme", "", "saved")
	c.record.ATSProvider, c.record.ATSTenant, c.record.ExternalJobID = "greenhouse", "boards.greenhouse.io/acme", "1"
	lookup := ExtensionCaptureLookup{CanonicalURL: "https://job-boards.greenhouse.io/acme/jobs/2", ATSProvider: "greenhouse", ATSTenant: "job-boards.greenhouse.io/acme", ExternalJobID: "2"}
	if !c.anotherPosting(lookup) {
		t.Error("two requisitions on one applicant system are two postings")
	}
	lookup.ExternalJobID = "1"
	if c.anotherPosting(lookup) {
		t.Error("one requisition on two hosts is one posting")
	}
	if !oneJobPath("https://acme.com/careers/42", "https://acme.com/careers/42/apply") {
		t.Error("an apply page belongs to its posting")
	}
	if oneJobPath("https://acme.com/careers/42", "https://acme.com/careers/43") {
		t.Error("two postings on one site")
	}
	if oneJobPath("https://acme.com/careers/jobs", "https://acme.com/careers/jobs/222") {
		t.Error("a list of jobs is not the posting under it")
	}
}

// One board or applicant system under several hosts still tells its ads apart.
func TestAnotherPostingAcrossHosts(t *testing.T) {
	for _, test := range []struct {
		name, saved, seen, page string
		another                 bool
	}{
		{"LinkedIn in two countries", "https://indeed.com/viewjob?jk=1", "https://linkedin.com/jobs/view/111", "https://uk.linkedin.com/jobs/view/engineer-222", true},
		{"the same LinkedIn ad", "https://indeed.com/viewjob?jk=1", "https://linkedin.com/jobs/view/111", "https://uk.linkedin.com/jobs/view/engineer-111", false},
		{"Indeed in two countries", "https://uk.indeed.com/viewjob?jk=aaa", "", "https://indeed.com/viewjob?jk=bbb", true},
		{"Greenhouse on two hosts", "https://job-boards.greenhouse.io/acme/jobs/111", "", "https://boards.greenhouse.io/acme/jobs/222", true},
		{"one Greenhouse posting on two hosts", "https://job-boards.greenhouse.io/acme/jobs/111", "", "https://boards.greenhouse.io/acme/jobs/111", false},
		{"another website", "https://indeed.com/viewjob?jk=1", "", "https://careers.acme.com/jobs/42", false},
	} {
		c := sameJobCandidateFor("a", test.saved, "Engineer", "Acme", "Austin, TX", "saved")
		if test.seen != "" {
			c.sightedURL = append(c.sightedURL, test.seen)
		}
		if got := c.anotherPosting(ExtensionCaptureLookup{CanonicalURL: test.page}); got != test.another {
			t.Errorf("%s: anotherPosting = %v, want %v", test.name, got, test.another)
		}
	}
}

func TestKeepSavedOnlyFillsBlanks(t *testing.T) {
	notes, blank, high, remote := "from the second site", "", "high", "remote"
	edits := extensionCaptureEdits{pending: true, update: ApplicationUpdate{Notes: &notes, Priority: &high, WorkMode: &remote, NextAction: &blank}}
	edits.keepSaved(&Application{Notes: "mine", Priority: "medium"})
	if edits.update.Notes != nil || edits.update.Priority != nil || edits.update.NextAction != nil {
		t.Fatalf("saved values were replaced: %+v", edits.update)
	}
	if edits.update.WorkMode == nil || !edits.pending {
		t.Fatal("a blank field should still be filled")
	}
}
