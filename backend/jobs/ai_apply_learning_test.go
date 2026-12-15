package jobs

import (
	"reflect"
	"testing"
)

func TestTitleFamily(t *testing.T) {
	cases := []struct{ title, norm, label string }{
		{"Senior Data Engineer II (Remote)", "data engineer", "Data Engineer"},
		{"Software Engineer III (Fullstack)", "software engineer", "Software Engineer"},
		{"Forward Deployed Engineer – AI & Trading", "forward deployed engineer", "Forward Deployed Engineer"},
		{"Sr. Manager, Technical Delivery", "manager", "Manager"},
		{"Senior AWS Developer (Java Spring Boot) 6454565", "aws developer", "Aws Developer"},
		{"AI Engineer", "ai engineer", "AI Engineer"},
		{"Senior", "", ""},
	}
	for _, c := range cases {
		norm, label := titleFamily(c.title)
		if norm != c.norm || label != c.label {
			t.Errorf("titleFamily(%q) = %q, %q; want %q, %q", c.title, norm, label, c.norm, c.label)
		}
	}
}

func TestRejectionHitsFor(t *testing.T) {
	job := JobMatchData{ID: "j1", Title: "Senior Data Engineer"}
	missing := []string{"Snowflake", "dbt", "Airflow", "Spark"}

	hits := rejectionHitsFor(job, missing, nil, "Not a fit")
	want := []rejectionHit{
		{Kind: "title", Norm: "data engineer", Label: "Data Engineer"},
		{Kind: "skill", Norm: "snowflake", Label: "Snowflake"},
		{Kind: "skill", Norm: "dbt", Label: "dbt"},
		{Kind: "skill", Norm: "airflow", Label: "Airflow"},
	}
	if !reflect.DeepEqual(hits, want) {
		t.Fatalf("hits = %#v\nwant %#v", hits, want)
	}

	for _, reason := range []string{"Salary", "Location", "Company", "Seniority"} {
		if got := rejectionHitsFor(job, missing, nil, reason); len(got) != 0 {
			t.Errorf("reason %q taught %v; want nothing", reason, got)
		}
	}

	// A family the candidate targets is not learned; skills still are.
	got := rejectionHitsFor(job, missing[:1], []string{"Data Engineer"}, "")
	if len(got) != 1 || got[0].Kind != "skill" {
		t.Errorf("preferred title still learned: %v", got)
	}

	// A lone generic word is too broad to learn.
	got = rejectionHitsFor(JobMatchData{ID: "j2", Title: "Sr. Manager, Delivery"}, nil, nil, "")
	if len(got) != 0 {
		t.Errorf("generic title learned: %v", got)
	}
}

func TestRejectionProfileApply(t *testing.T) {
	rp := newRejectionProfile([]RejectionPattern{
		{Kind: "title", Key: "data engineer", Label: "Data Engineer", Source: "learned", Rejected: 2},
		{Kind: "skill", Key: "snowflake", Label: "Snowflake", Source: "learned", Rejected: 5},
		{Kind: "skill", Key: "kubernetes", Label: "Kubernetes", Source: "learned", Rejected: 1, Muted: true},
		{Kind: "title", Key: "sales engineer", Label: "Sales Engineer", Source: "manual"},
	})

	m := MatchResult{Score: 80, MissingSkills: []string{"Snowflake", "Kubernetes"}}
	if blocked := rp.apply("Senior Data Engineer II", &m); blocked {
		t.Fatal("learned title must not block")
	}
	// title 2 hits × 5 = 10, skill capped at 9, muted Kubernetes ignored.
	if m.Score != 61 || m.RejectionPenalty != 19 {
		t.Errorf("score %d penalty %d; want 61, 19", m.Score, m.RejectionPenalty)
	}
	if !reflect.DeepEqual(m.RejectionMatches, []string{"Data Engineer", "Snowflake"}) {
		t.Errorf("matches = %v", m.RejectionMatches)
	}

	untouched := MatchResult{Score: 70, MissingSkills: []string{"Go"}}
	rp.apply("Backend Engineer", &untouched)
	if untouched.Score != 70 || untouched.RejectionPenalty != 0 {
		t.Errorf("unrelated job changed: %+v", untouched)
	}

	if !rp.apply("Senior Sales Engineer", &MatchResult{Score: 90}) {
		t.Error("manual title pattern must block the job")
	}

	heavy := newRejectionProfile([]RejectionPattern{
		{Kind: "title", Key: "data engineer", Label: "Data Engineer", Rejected: 9},
		{Kind: "skill", Key: "a", Label: "A", Source: "manual"},
		{Kind: "skill", Key: "b", Label: "B", Source: "manual"},
	})
	capped := MatchResult{Score: 20, MissingSkills: []string{"A", "B"}}
	heavy.apply("Data Engineer", &capped)
	if capped.RejectionPenalty != maxRejectionPenalty || capped.Score != 0 {
		t.Errorf("penalty %d score %d; want cap %d and floor 0", capped.RejectionPenalty, capped.Score, maxRejectionPenalty)
	}
}

func TestAutoQueuesScoreAndReviewQueue(t *testing.T) {
	hybrid := AIApplySettings{Enabled: true, Mode: "hybrid", AutoThreshold: 75, ReviewQueueCap: 3}
	if !autoQueuesScore(hybrid, 75) || autoQueuesScore(hybrid, 74) || autoQueuesScore(hybrid, -1) {
		t.Error("hybrid threshold not applied")
	}
	if autoQueuesScore(AIApplySettings{Enabled: false, Mode: "auto"}, 99) {
		t.Error("paused AI Apply must not queue")
	}
	if !autoQueuesScore(AIApplySettings{Enabled: true, Mode: "auto"}, 1) {
		t.Error("auto mode queues everything")
	}
	if autoQueuesScore(AIApplySettings{Enabled: true, Mode: "manual"}, 99) {
		t.Error("manual mode queues nothing")
	}

	scores := []int{92, 80, 70, 65, 60, 55}
	id := func(s int) int { return s }
	got := limitReviewQueue(scores, id, hybrid, 1)
	// Both ≥75 auto-queue; two review slots remain (cap 3, one waiting).
	if !reflect.DeepEqual(got, []int{92, 80, 70, 65}) {
		t.Errorf("hybrid queue = %v", got)
	}
	manual := AIApplySettings{Enabled: true, Mode: "manual", ReviewQueueCap: 3}
	if got := limitReviewQueue(scores, id, manual, 3); len(got) != 0 {
		t.Errorf("full review queue still added %v", got)
	}
	auto := AIApplySettings{Enabled: true, Mode: "auto", ReviewQueueCap: 3}
	if got := limitReviewQueue(scores, id, auto, 50); len(got) != len(scores) {
		t.Errorf("auto mode must ignore the review queue, got %v", got)
	}
}

func TestGuessAnswerCategoryAndLibraryWorthy(t *testing.T) {
	cases := map[string]string{
		"Will you now or in the future require visa sponsorship?": "work_auth",
		"What is your current annual salary in USD?":              "compensation",
		"Are you willing to relocate?":                            "relocation",
		"What is your gender?":                                    "eeo",
		"How many years of Go experience do you have?":            "general",
	}
	for q, want := range cases {
		if got := guessAnswerCategory(q); got != want {
			t.Errorf("guessAnswerCategory(%q) = %q; want %q", q, got, want)
		}
	}
	if !libraryWorthy(RunAnswer{Label: "How many years of Go experience do you have?", Answer: "8", Source: "ai"}) {
		t.Error("factual AI answer should be saved")
	}
	for _, a := range []RunAnswer{
		{Label: "Why do you want to work here?", Answer: "Because", Source: "ai"},
		{Label: "Years of Go?", Answer: "8", Source: "library"},
		{Label: "I certify the above is true", Answer: "Yes", Source: "ai"},
		{Label: "Years of Go?", Answer: "", Source: "ai"},
	} {
		if libraryWorthy(a) {
			t.Errorf("libraryWorthy(%+v) = true", a)
		}
	}
}

func TestClampInt(t *testing.T) {
	if clampInt(0, 45, 95, 75) != 75 || clampInt(10, 45, 95, 75) != 45 || clampInt(120, 45, 95, 75) != 95 || clampInt(60, 45, 95, 75) != 60 {
		t.Error("clampInt bounds wrong")
	}
}
