package jobs

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestApplicantProfileReportsVaultFieldsAtTheTopLevel(t *testing.T) {
	t.Parallel()
	p := ApplicantProfile{FullName: "Ada Lovelace", Extra: json.RawMessage(`{
		"firstName":"Ada","noticePeriod":"2 weeks","custom":1,
		"languages":[{"language":"French","proficiency":"Fluent"}],
		"certifications":[{"name":"CKA","issuer":"CNCF","year":"2023"}]
	}`)}
	encoded, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	var out map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &out); err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]string{
		"firstName":      `"Ada"`,
		"lastName":       `""`,
		"preferredName":  `""`,
		"noticePeriod":   `"2 weeks"`,
		"languages":      `[{"language":"French","proficiency":"Fluent"}]`,
		"certifications": `[{"name":"CKA","issuer":"CNCF","year":"2023"}]`,
		"extra":          `{"custom":1}`,
	} {
		if string(out[key]) != want {
			t.Errorf("%s = %s, want %s", key, out[key], want)
		}
	}
	empty, _ := json.Marshal(ApplicantProfile{})
	if !strings.Contains(string(empty), `"languages":[]`) || !strings.Contains(string(empty), `"certifications":[]`) {
		t.Fatalf("empty profile = %s", empty)
	}
}

func putProfile(t *testing.T, store *extensionTestStore, body string) *httptest.ResponseRecorder {
	t.Helper()
	return serve(extensionTestMux(store), httptest.NewRequest(http.MethodPut, "/api/jobs/applicant-profile", strings.NewReader(body)))
}

func storedExtra(t *testing.T, store *extensionTestStore) map[string]json.RawMessage {
	t.Helper()
	var extra map[string]json.RawMessage
	if err := json.Unmarshal(store.applicantProfile.Extra, &extra); err != nil {
		t.Fatalf("stored extra %s: %v", store.applicantProfile.Extra, err)
	}
	return extra
}

func TestApplicantProfilePutWritesOnlyTheVaultFieldsItSends(t *testing.T) {
	t.Parallel()
	store := &extensionTestStore{applicantProfile: ApplicantProfile{
		FullName: "Ada Lovelace",
		Extra:    json.RawMessage(`{"lastName":"Lovelace","noticePeriod":"1 month","custom":"keep"}`),
	}}
	res := putProfile(t, store, `{
		"firstName":"  Ada ",
		"languages":[{"language":"French","proficiency":"Fluent"},{"language":"  ","proficiency":"x"}],
		"certifications":[{"name":"CKA","issuer":"CNCF","year":2023}],
		"noticePeriod":""
	}`)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	extra := storedExtra(t, store)
	for key, want := range map[string]string{
		"firstName":      `"Ada"`,
		"lastName":       `"Lovelace"`,
		"custom":         `"keep"`,
		"languages":      `[{"language":"French","proficiency":"Fluent"}]`,
		"certifications": `[{"name":"CKA","issuer":"CNCF","year":"2023"}]`,
	} {
		if string(extra[key]) != want {
			t.Errorf("stored %s = %s, want %s", key, extra[key], want)
		}
	}
	if _, kept := extra["noticePeriod"]; kept {
		t.Error("an empty noticePeriod did not clear the stored one")
	}
	if store.applicantProfile.FullName != "Ada Lovelace" {
		t.Errorf("fullName = %q", store.applicantProfile.FullName)
	}
	var body struct {
		Profile map[string]json.RawMessage `json:"profile"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if string(body.Profile["firstName"]) != `"Ada"` || string(body.Profile["lastName"]) != `"Lovelace"` {
		t.Fatalf("response profile = %s", res.Body.String())
	}
}

func TestApplicantProfilePutIgnoresVaultKeysInExtra(t *testing.T) {
	t.Parallel()
	store := &extensionTestStore{applicantProfile: ApplicantProfile{Extra: json.RawMessage(`{"firstName":"Ada"}`)}}
	if res := putProfile(t, store, `{"extra":{"firstName":"Mallory","lastName":"Stale","custom":"new"}}`); res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	extra := storedExtra(t, store)
	if string(extra["firstName"]) != `"Ada"` || extra["lastName"] != nil || string(extra["custom"]) != `"new"` {
		t.Fatalf("stored extra = %s", store.applicantProfile.Extra)
	}
}

func TestApplicantProfilePutValidatesCertificationYears(t *testing.T) {
	t.Parallel()
	store := &extensionTestStore{}
	for _, year := range []string{`"23"`, `"next year"`, `3023`} {
		if res := putProfile(t, store, `{"certifications":[{"name":"CKA","year":`+year+`}]}`); res.Code != http.StatusBadRequest {
			t.Fatalf("year %s: status = %d", year, res.Code)
		}
	}
	if res := putProfile(t, store, `{"certifications":[{"name":"CKA","year":null},{"name":"AWS SA","year":"2021"}]}`); res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
}

func TestResumeHistoryMapsTheParsedResume(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
	mapping := json.RawMessage(`{
		"experience":[
			{"company":"Acme","role":"Staff Engineer","location":"Berlin","start":"03/2021","end":"Present",
			 "bullets":[{"text":"Led the platform team"},{"text":" "},{"text":"Cut costs 30%"}]},
			{"company":"Initech","role":"Engineer","start":"2017","end":"Feb 2021"},
			{"company":"","role":""}
		],
		"education":[{"school":"MIT","degree":"BSc in Computer Science","start":"2013","end":"2017"},
			{"school":"Open University","degree":"Master of Business Administration","start":"2022-09","end":"current"}]
	}`)
	work, education := resumeHistory(mapping, now)
	if len(work) != 2 || len(education) != 2 {
		t.Fatalf("work = %+v education = %+v", work, education)
	}
	if w := work[0]; w.Company != "Acme" || w.Title != "Staff Engineer" || w.Location != "Berlin" || w.StartDate != "2021-03" ||
		w.EndDate != "" || !w.Current || w.Summary != "Led the platform team\nCut costs 30%" {
		t.Fatalf("work[0] = %+v", w)
	}
	if w := work[1]; w.StartDate != "2017-01" || w.EndDate != "2021-02" || w.Current {
		t.Fatalf("work[1] = %+v", w)
	}
	if e := education[0]; e.School != "MIT" || e.Degree != "BSc" || e.Field != "Computer Science" || e.StartDate != "2013-01" || e.EndDate != "2017-12" {
		t.Fatalf("education[0] = %+v", e)
	}
	if e := education[1]; e.Degree != "Master of Business Administration" || e.Field != "" || e.StartDate != "2022-09" || e.EndDate != "" {
		t.Fatalf("education[1] = %+v", e)
	}
	many := `{"experience":[` + strings.TrimSuffix(strings.Repeat(`{"company":"C","role":"R"},`, 12), ",") + `]}`
	if work, _ := resumeHistory(json.RawMessage(many), now); len(work) != maxVaultResumeEntries {
		t.Fatalf("work entries = %d", len(work))
	}
	if work, education := resumeHistory(nil, now); work == nil || education == nil || len(work)+len(education) != 0 {
		t.Fatal("empty mapping must give empty arrays")
	}
}

func TestBootstrapVaultCarriesTheRicherProfile(t *testing.T) {
	t.Parallel()
	const token = "ljx_vault-token"
	store := &extensionTestStore{
		authTokenHash: extensionTokenHash(token),
		applicantProfile: ApplicantProfile{
			FullName:          "Ada King Lovelace",
			ApplyInboxAddress: "u_ada@careers.example.com",
			Extra:             json.RawMessage(`{"preferredName":"Ada","languages":[{"language":"French","proficiency":"Fluent"}]}`),
		},
	}
	resumes := &fakeExtensionResumeLookup{resumeID: "77777777-7777-7777-7777-777777777777", mapping: json.RawMessage(`{
		"experience":[{"company":"Acme","role":"Engineer","start":"2020-01","end":"2022-06"}],
		"education":[{"school":"MIT","degree":"BSc, Mathematics","start":"2014","end":"2018"}]
	}`)}
	handler := newTestHandler(store, fakeAuth{p: proProfile()}, resumes, nil, nil, nil)
	mux := http.NewServeMux()
	handler.Register(mux)
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/bootstrap", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res := serve(mux, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", res.Code, res.Body.String())
	}
	var body struct {
		Profile struct {
			Email          string                 `json:"email"`
			FirstName      string                 `json:"firstName"`
			LastName       string                 `json:"lastName"`
			PreferredName  string                 `json:"preferredName"`
			Languages      []ProfileLanguage      `json:"languages"`
			Certifications []ProfileCertification `json:"certifications"`
			WorkHistory    []vaultWorkEntry       `json:"workHistory"`
			Education      []vaultEducationEntry  `json:"education"`
		} `json:"profile"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	p := body.Profile
	if p.Email != "u_ada@careers.example.com" || p.FirstName != "Ada" || p.LastName != "King Lovelace" || p.PreferredName != "Ada" {
		t.Fatalf("profile = %+v", p)
	}
	if len(p.Languages) != 1 || p.Certifications == nil {
		t.Fatalf("languages = %+v certifications = %+v", p.Languages, p.Certifications)
	}
	if len(p.WorkHistory) != 1 || p.WorkHistory[0].EndDate != "2022-06" || len(p.Education) != 1 || p.Education[0].Field != "Mathematics" {
		t.Fatalf("work = %+v education = %+v", p.WorkHistory, p.Education)
	}
}
