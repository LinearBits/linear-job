package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const studioResumeID = "007c7fb1-2318-4e1e-8787-bbc559544a8a"

type studioResumeFake struct {
	ResumeSource
	mapping string
}

func (s *studioResumeFake) ResumeMappingForOwner(_ context.Context, id, owner string) (json.RawMessage, bool, error) {
	return json.RawMessage(s.mapping), id == studioResumeID && owner == "owner", nil
}

type studioJobsFake struct {
	Store
	jobs    []JobSummary
	details []JobMatchData
	filter  JobFilter
	ids     []string
	owner   string
}

func (s *studioJobsFake) ListJobs(_ context.Context, f JobFilter) (JobsPage, error) {
	s.filter = f
	return JobsPage{Jobs: append([]JobSummary(nil), s.jobs...)}, nil
}

func (s *studioJobsFake) ListJobsForMatchForOwner(_ context.Context, ids []string, owner string) ([]JobMatchData, error) {
	s.ids, s.owner = ids, owner
	return s.details, nil
}

func studioRequest(h *Handler, id string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/resumes/"+id+"/matches", nil)
	req.SetPathValue("id", id)
	rec := httptest.NewRecorder()
	h.handleStudioMatches(rec, req)
	return rec
}

func TestStudioMatchesAccess(t *testing.T) {
	resumes := &studioResumeFake{mapping: `{"skills":[{"name":"Go"}]}`}
	h := NewHandler(nil, guestWorkSearchAuth{}, resumes, fakeAIKeys{}, nil, nil)
	want := func(id string, code int) {
		t.Helper()
		if got := studioRequest(h, id); got.Code != code {
			t.Fatalf("got %d %s, want %d", got.Code, got.Body.String(), code)
		}
	}
	want(studioResumeID, 401)
	h.auth = fakeAuthAllowing("other")
	want(studioResumeID, 404)
	h.auth = fakeAuthAllowing("owner")
	want("invalid", 400)
	want(studioResumeID, 412)
	resumes.mapping = `{"contact":{"name":"Private"}}`
	want(studioResumeID, 422)
}

func TestStudioMatchesRankAndCache(t *testing.T) {
	resumes := &studioResumeFake{mapping: `{"contact":{"headline":"Backend Engineer","name":"Private","email":"private@example.test"},"summary":"Go developer at contact@example.test","skills":[{"name":"Go","tags":["Golang"]}],"experience":[{"company":"Secret","role":"Backend Engineer","bullets":[{"text":"Built services"}]}]}`}
	repo := &studioJobsFake{
		jobs:    []JobSummary{{ID: "first", Title: "Backend Engineer"}, {ID: "second", Title: "Developer"}, {ID: "hidden", Title: "Analyst"}},
		details: []JobMatchData{{ID: "second", Description: "Go and SQL"}, {ID: "first", Description: strings.Repeat("Company ", 140) + "Requirements: React"}},
	}
	h := NewHandler(repo, fakeAuthAllowing("owner"), resumes, fakeAIKeys{key: "sk-user-owned", ok: true}, nil, nil)
	original := http.DefaultTransport
	defer func() { http.DefaultTransport = original }()
	calls := 0
	fail := true
	http.DefaultTransport = aiProviderRoundTripFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.Header.Get("Authorization") != "Bearer sk-user-owned" {
			t.Fatal("expected personal provider")
		}
		var chat struct{ Messages []struct{ Content string } }
		if err := json.NewDecoder(req.Body).Decode(&chat); err != nil || len(chat.Messages) != 2 {
			t.Fatalf("bad prompt envelope: %v", err)
		}
		text := chat.Messages[1].Content
		for _, forbidden := range []string{"Private", "Secret", "example.test", studioResumeID, "hidden", "first", "second"} {
			if strings.Contains(text, forbidden) {
				t.Fatalf("unexpected %q in projection", forbidden)
			}
		}
		var in studioInput
		if json.Unmarshal([]byte(text), &in) != nil || len(in.Jobs) != 2 || len(in.Applicant.Skills) != 1 || !strings.Contains(in.Jobs[0].Description, "React") || len(in.Jobs[0].Description) > 650 {
			t.Fatalf("wrong shortlist or evidence: %s", text)
		}
		content := `{"scores":[{"n":1,"score":37,"reason":"React is absent.","matched":[],"missing":["React"]},{"n":2,"score":91,"reason":"Go services experience.","matched":["Go","Go","SQL","Invented"],"missing":["SQL","Go"]}]}`
		if fail {
			content = strings.Replace(content, `"n":2`, `"n":1`, 1)
		}
		body, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": content}}}})
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(bytes.NewReader(body))}, nil
	})
	if got := studioRequest(h, studioResumeID); got.Code != 502 {
		t.Fatalf("duplicate number must fail: %d", got.Code)
	}
	fail = false
	check := func(wantCalls int) {
		t.Helper()
		got := studioRequest(h, studioResumeID)
		var page ResumeMatchesPage
		if got.Code != 200 || json.Unmarshal(got.Body.Bytes(), &page) != nil || len(page.Matches) != 2 || calls != wantCalls {
			t.Fatalf("got %d %s after %d calls (want %d)", got.Code, got.Body.String(), calls, wantCalls)
		}
		best := page.Matches[0]
		if best.Job.ID != "second" || best.Match.ScorerVersion != "llm-v1" || best.Match.Score != 91 || strings.Join(best.Match.MatchedSkills, ",") != "Go" || strings.Join(best.Match.MissingSkills, ",") != "SQL" {
			t.Fatalf("unexpected match: %+v", best)
		}
		if f := repo.filter; f.ResumeID != "" || f.Sort != "fresh" || f.Status != "active" || !f.ApplyableOnly || f.MutedBy != "owner" || f.ViewerProfileID != "owner" || len(f.Skills) != 1 || repo.owner != "owner" {
			t.Fatalf("wrong catalog scope: %+v", f)
		}
	}
	check(2)
	check(2)
	resumes.mapping = strings.Replace(resumes.mapping, "Built services", "Built Go APIs", 1)
	check(3)
	repo.details[0].Description += " and Python"
	check(4)
	repo.jobs = nil
	if got := studioRequest(h, studioResumeID); got.Code != 200 || !strings.Contains(got.Body.String(), `"matches":[]`) || calls != 4 {
		t.Fatal("empty shortlist must skip the provider")
	}
}

func TestStudioMatchesBatchBounds(t *testing.T) {
	repo := &studioJobsFake{}
	for i := range 48 {
		id := fmt.Sprint(i)
		repo.jobs = append(repo.jobs, JobSummary{ID: id, Title: "Other"})
		repo.details = append(repo.details, JobMatchData{ID: id, Description: strings.Repeat("詳細 ", 500)})
	}
	repo.jobs[47].Title = "Backend Engineer"
	h := &Handler{repo: repo}
	jobs, openings, err := h.studioShortlist(context.Background(), "owner", studioApplicant{Headline: "Backend Engineer"})
	if err != nil || len(repo.ids) != studioBatchSize || len(jobs) != studioBatchSize || jobs[0].ID != "47" || len([]rune(openings[0].Description)) > 640 {
		t.Fatalf("unexpected discovery: %v, %v", repo.ids, err)
	}
}

func TestStudioMatchesRejectInvalidScores(t *testing.T) {
	in := studioInput{Jobs: []studioOpening{{N: 1}}}
	for _, reply := range []string{
		`{"scores":[]}`,
		`{"scores":[{"n":2,"score":33,"reason":"wrong job","matched":[],"missing":[]}]}`,
		`{"scores":[{"n":1,"reason":"no score","matched":[],"missing":[]}]}`,
		`{"scores":[{"n":1,"score":-1,"reason":"too low","matched":[],"missing":[]}]}`,
		`{"scores":[{"n":1,"score":101,"reason":"too high","matched":[],"missing":[]}]}`,
		`{"scores":[{"n":1,"score":20,"reason":" ","matched":[],"missing":[]}]}`,
	} {
		if _, err := in.validate(json.RawMessage(reply)); err == nil {
			t.Errorf("accepted %s", reply)
		}
	}
}
