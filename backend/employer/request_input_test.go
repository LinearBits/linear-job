package employer

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestDecodeJSONSaysWhatIsWrong(t *testing.T) {
	for name, tc := range map[string]struct {
		body string
		want int
	}{
		"unknown field": {`{"name":"a","extra":1}`, http.StatusBadRequest},
		"two values":    {`{"name":"a"}{}`, http.StatusBadRequest},
		"too large":     {`{"name":"` + strings.Repeat("a", maxRequestBytes) + `"}`, http.StatusRequestEntityTooLarge},
	} {
		var body struct{ Name string }
		rec := httptest.NewRecorder()
		if decodeJSON(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(tc.body)), &body) || rec.Code != tc.want {
			t.Errorf("%s: status = %d, want %d", name, rec.Code, tc.want)
		}
	}
	var body struct{ Name string }
	rec := httptest.NewRecorder()
	if !decodeJSON(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"name":"a\u0000b"}`)), &body) || body.Name != "ab" {
		t.Errorf("name = %q, status = %d", body.Name, rec.Code)
	}
}

func TestInterviewUpdateNamesTheProblem(t *testing.T) {
	now := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	current := EmployerInterview{StartsAt: now.Add(time.Hour), EndsAt: now.Add(2 * time.Hour), Timezone: "UTC", Status: "scheduled"}
	past := now.Add(-time.Hour)
	for name, tc := range map[string]struct {
		change func(*EmployerInterview)
		patch  interviewBody
		want   string
	}{
		"link":     {func(i *EmployerInterview) { i.MeetingURL = "zoom" }, interviewBody{}, "full meeting link"},
		"zone":     {func(i *EmployerInterview) { i.Timezone = "Local" }, interviewBody{}, "valid time zone"},
		"in past":  {func(i *EmployerInterview) { i.StartsAt = past }, interviewBody{StartsAt: &past}, "in the future"},
		"canceled": {func(i *EmployerInterview) { i.Status = "cancelled"; i.Notes = strings.Repeat("n", 10001) }, interviewBody{}, "team note"},
	} {
		updated := current
		tc.change(&updated)
		err := validateInterviewUpdate(current, updated, tc.patch, now)
		if !errors.Is(err, ErrInvalidInterview) || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
}
