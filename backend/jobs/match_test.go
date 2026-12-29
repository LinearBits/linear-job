package jobs

import (
	"encoding/json"
	"reflect"
	"slices"
	"sort"
	"testing"
)

func TestNormalizeSkillToken(t *testing.T) {
	cases := map[string]string{
		"Golang":     "go",
		"JS":         "javascript",
		"ts":         "typescript",
		"Postgres":   "postgresql",
		"K8s":        "kubernetes",
		"React.js":   "react",
		"node.js":    "nodejs",
		"  Python  ": "python",
		"Rails":      "ruby on rails",
		"(Docker)":   "docker",
		".NET":       ".net",
	}
	for in, want := range cases {
		if got := normalizeSkillToken(in); got != want {
			t.Errorf("normalizeSkillToken(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestExtractSkills(t *testing.T) {
	tests := []struct {
		name string
		text string
		want []string
	}{
		{
			name: "unigrams with aliases",
			text: "We use Golang, Postgres and K8s in production.",
			want: []string{"go", "kubernetes", "postgresql"},
		},
		{
			name: "unambiguous standalone alias",
			text: "Golang",
			want: []string{"go"},
		},
		{
			name: "multi-word skills",
			text: "Experience with machine learning and Ruby on Rails required; GitHub Actions a plus.",
			want: []string{"github actions", "machine learning", "ruby on rails"},
		},
		{
			name: "slashed list",
			text: "Frontend in React/Vue with CI/CD pipelines",
			want: []string{"ci cd", "react", "vue"},
		},
		{
			name: "no tech tokens",
			text: "Looking for a motivated self-starter with great communication.",
			want: []string{},
		},
		{
			name: "punctuation and case noise",
			text: "TypeScript! Node.js? (AWS) [Docker]; c++ & C#",
			want: []string{"aws", "c#", "c++", "docker", "nodejs", "typescript"},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := extractSkills(tc.text, nil)
			keys := make([]string, 0, len(got))
			for k := range got {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			if !reflect.DeepEqual(keys, tc.want) {
				t.Errorf("extractSkills(%q) = %v, want %v", tc.text, keys, tc.want)
			}
		})
	}
}

func TestMatchGoFromSummaryAndBullets(t *testing.T) {
	t.Parallel()
	job := JobMatchData{
		Title:       "Backend Engineer",
		Description: "Required: Go, PostgreSQL and Kubernetes. Preferred: React and AWS. Build reliable APIs.",
	}
	for _, tc := range []struct {
		name    string
		mapping string
	}{
		{"summary", `{"summary":"Backend engineer building PostgreSQL services in Go and React."}`},
		{"bullet", `{"experience":[{"bullets":[{"text":"Improved Go and PostgreSQL throughput by 30%."}]}]}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := evaluateJobMatch(json.RawMessage(tc.mapping), job)
			if !slices.Contains(got.MatchedSkills, "go") || slices.Contains(got.MissingSkills, "go") {
				t.Fatalf("Go evidence not credited: %+v", got)
			}
		})
	}
	if got := extractSkills("Go above and beyond. We go in person and go to market.", nil); got["go"] {
		t.Fatal("ordinary uses of go should not be credited")
	}
}

func TestResumeSkillSet(t *testing.T) {
	mapping := json.RawMessage(`{
		"skills": [
			{"name": "Golang", "tags": ["backend"]},
			{"name": "React / Next.js", "tags": []}
		],
		"experience": [
			{"bullets": [{"text": "Built event pipelines on Kafka and Postgres"}]}
		],
		"projects": [
			{"bullets": [{"text": "Deployed with Docker and Terraform on AWS"}]}
		]
	}`)
	skills := resumeSkillSet(mapping)
	for _, want := range []string{"go", "react", "next.js", "kafka", "postgresql", "docker", "terraform", "aws"} {
		if !skills[want] {
			t.Errorf("resumeSkillSet missing %q (got %v)", want, skills)
		}
	}
	if skills["motivated"] {
		t.Error("resumeSkillSet picked up a non-lexicon token")
	}
}

func TestExtractSkillsIgnoresNonEnglishNoise(t *testing.T) {
	// German/French job text must not manufacture phantom skills: "für"→"r",
	// "c'est"→"c", or the old "es"→elasticsearch alias.
	skills := extractSkills("Wir suchen für unser Team. C'est un rôle. Es gibt viele Vorteile.", nil)
	if len(skills) != 0 {
		t.Errorf("expected no skills from non-English noise, got %v", skills)
	}
	// Real skills embedded in the same sentence still register.
	mixed := extractSkills("Erfahrung mit Go, Kubernetes und Elasticsearch.", nil)
	for _, want := range []string{"go", "kubernetes", "elasticsearch"} {
		if !mixed[want] {
			t.Errorf("expected %q from mixed-language text, got %v", want, mixed)
		}
	}
}

func TestResumeSkillSetSummaryOnly(t *testing.T) {
	// The rules-based parser drops the whole resume into summary with empty
	// skills/experience — matching must still find lexicon skills there.
	mapping := json.RawMessage(`{
		"skills": [],
		"summary": "SKILLS\nGo, PostgreSQL, Kubernetes\n\nEXPERIENCE\n- Built dashboards with React and TypeScript",
		"experience": [],
		"projects": []
	}`)
	skills := resumeSkillSet(mapping)
	for _, want := range []string{"go", "postgresql", "kubernetes", "react", "typescript"} {
		if !skills[want] {
			t.Errorf("resumeSkillSet missing %q from summary (got %v)", want, skills)
		}
	}
}

func TestScoreJobMatch(t *testing.T) {
	resume := resumeSkillSet(json.RawMessage(`{
		"skills": [
			{"name": "Go"}, {"name": "PostgreSQL"}, {"name": "Docker"}, {"name": "TypeScript"}
		],
		"experience": [
			{"bullets": [{"text": "Operated Kubernetes clusters with Terraform"}]}
		]
	}`))

	tests := []struct {
		name        string
		job         JobMatchData
		wantScore   int
		wantMatched []string
		wantMissing []string
	}{
		{
			name: "full overlap",
			job: JobMatchData{
				Title:       "Senior Golang Engineer",
				Department:  "Platform",
				Description: "You will build services in Go with Postgres, Docker and K8s.",
			},
			// Full coverage of 5 weight units, damped for thin evidence:
			// 50 + 50*5/8 = 81.
			wantScore:   81,
			wantMatched: []string{"docker", "go", "kubernetes", "postgresql"},
			wantMissing: []string{},
		},
		{
			name: "partial overlap with title weighting",
			job: JobMatchData{
				Title:       "Go Developer",
				Description: "Requirements: Go, Ruby on Rails, MySQL, Redis.",
			},
			// go weighs 2 of total 5 (rails/mysql/redis miss at 1 each).
			wantScore:   40,
			wantMatched: []string{"go"},
			wantMissing: []string{"mysql", "redis", "ruby on rails"},
		},
		{
			name: "no requirements detected",
			job: JobMatchData{
				Title:       "Head of People",
				Department:  "Operations",
				Description: "Own our hiring and culture programs end to end.",
			},
			wantScore:   0,
			wantMatched: []string{},
			wantMissing: []string{},
		},
		{
			name: "zero overlap",
			job: JobMatchData{
				Title:       "iOS Engineer",
				Description: "Swift and Objective-C required.",
			},
			wantScore:   0,
			wantMatched: []string{},
			wantMissing: []string{"ios", "objective-c", "swift"},
		},
		{
			name: "small overlap floors at 5",
			job: JobMatchData{
				Title: "Data Engineer",
				Description: "Spark, Airflow, dbt, Snowflake, BigQuery, Hadoop, Kafka, Scala, Java, " +
					"Python, R, Tableau, SQL, ETL, Rust, Ruby, PHP, MySQL, Redis, MongoDB, " +
					"Cassandra, DynamoDB, ClickHouse, Elasticsearch, and Docker experience wanted.",
			},
			// 1 of 25 tokens matched = 4% raw, floored at 5.
			wantScore:   5,
			wantMatched: []string{"docker"},
			wantMissing: []string{
				"airflow", "bigquery", "cassandra", "clickhouse", "dbt", "dynamodb",
				"elasticsearch", "etl", "hadoop", "java", "kafka", "mongodb", "mysql",
				"php", "python", "r", "redis", "ruby", "rust", "scala", "snowflake",
				"spark", "sql", "tableau",
			},
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := scoreJobMatch(resume, tc.job)
			if got.Score != tc.wantScore {
				t.Errorf("score = %d, want %d", got.Score, tc.wantScore)
			}
			if !reflect.DeepEqual(got.MatchedSkills, tc.wantMatched) {
				t.Errorf("matched = %v, want %v", got.MatchedSkills, tc.wantMatched)
			}
			if !reflect.DeepEqual(got.MissingSkills, tc.wantMissing) {
				t.Errorf("missing = %v, want %v", got.MissingSkills, tc.wantMissing)
			}
		})
	}
}

func TestScoreJobMatchDeterministic(t *testing.T) {
	resume := map[string]bool{"go": true, "react": true}
	job := JobMatchData{Title: "Fullstack Engineer", Description: "Go, React, GraphQL, Redis, AWS"}
	first := scoreJobMatch(resume, job)
	for i := 0; i < 10; i++ {
		if got := scoreJobMatch(resume, job); !reflect.DeepEqual(got, first) {
			t.Fatalf("run %d: %+v != %+v", i, got, first)
		}
	}
}

func TestScoreJobMatchExplainsEvaluation(t *testing.T) {
	resume := map[string]bool{
		"go": true, "postgresql": true, "docker": true, "typescript": true,
	}
	got := scoreJobMatch(resume, JobMatchData{
		Title:       "Go Engineer",
		Description: "Build services with Go, PostgreSQL, Docker, Kubernetes, and Kafka.",
	})

	if got.Verdict == "" || got.Summary == "" || got.Confidence == "" {
		t.Fatalf("expected verdict, summary, and confidence, got %+v", got)
	}
	if got.RequirementCount != 5 {
		t.Fatalf("requirement count = %d, want 5", got.RequirementCount)
	}
	if !reflect.DeepEqual(got.ResumeOnlySkills, []string{"typescript"}) {
		t.Fatalf("resume-only skills = %v", got.ResumeOnlySkills)
	}
	if len(got.Recommendations) < 2 {
		t.Fatalf("expected actionable recommendations, got %v", got.Recommendations)
	}
}

func TestEvaluateJobMatchIncludesRoleAlignment(t *testing.T) {
	mapping := json.RawMessage(`{
		"skills": [{"name": "Go"}],
		"experience": [{"role": "Senior Platform Engineer", "bullets": []}]
	}`)
	got := evaluateJobMatch(mapping, JobMatchData{
		Title:       "Platform Engineer",
		Department:  "Infrastructure",
		Description: "Build Go services.",
	})
	if got.RoleScore != 50 {
		t.Fatalf("role score = %d, want 50", got.RoleScore)
	}
	if !reflect.DeepEqual(got.MatchedRoleTerms, []string{"platform"}) {
		t.Fatalf("matched role terms = %v", got.MatchedRoleTerms)
	}
	if len(got.Recommendations) == 0 {
		t.Fatal("expected role-aware recommendation")
	}
}

func TestSingleSharedSkillCannotEstablishFitForAnUnrelatedRole(t *testing.T) {
	mapping := json.RawMessage(`{"skills":[{"name":"Security"}],"experience":[{"role":"Software Engineer"}]}`)
	got := evaluateJobMatch(mapping, JobMatchData{Title: "Director, Platform and API Security", Description: "Lead the security program."})
	if got.Confidence != "low" || got.RoleScore != 0 || got.Score >= 60 || got.SkillScore <= got.Score {
		t.Fatalf("thin evidence advertised as a strong overall fit: %+v", got)
	}
}

func TestScoreJobMatchDampsASingleMatchedSkill(t *testing.T) {
	resume := map[string]bool{"llm": true, "go": true, "python": true}
	thin := scoreJobMatch(resume, JobMatchData{
		Title:       "Forward Deployed Engineer, Internship",
		Description: "Work with customers on LLM projects.",
	})
	if thin.Score >= 80 || thin.Score < 50 {
		t.Fatalf("1-of-1 skill score = %d, want a promising-but-not-excellent 50..79", thin.Score)
	}
	broad := scoreJobMatch(map[string]bool{
		"go": true, "python": true, "postgresql": true, "kafka": true, "kubernetes": true,
		"aws": true, "terraform": true, "docker": true, "redis": true, "grpc": true,
	}, JobMatchData{
		Title:       "Senior Backend Engineer",
		Description: "Go, Python, PostgreSQL, Kafka, Kubernetes, AWS, Terraform, Docker, Redis, gRPC.",
	})
	if broad.Score <= thin.Score {
		t.Fatalf("broad full match %d should outrank a single-skill match %d", broad.Score, thin.Score)
	}
}
