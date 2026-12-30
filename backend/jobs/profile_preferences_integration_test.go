package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestProfileAndPreferenceExtrasRoundTrip(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, profileID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()
	repo := NewRepository(db)
	handler := NewHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID}}, nil, nil, nil, nil)

	put := func(path, body string, h func(http.ResponseWriter, *http.Request)) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodPut, path, bytes.NewBufferString(body)))
		return rec
	}

	// Applicant profile: new fields save and read back.
	rec := put("/api/jobs/applicant-profile", `{
		"fullName":"Ada Lovelace","city":"London","postalCode":"N1 9GU","country":"United Kingdom",
		"dateOfBirth":"1990-05-01","startMode":"asap","employmentStatus":"employed",
		"authorizedCountries":["UK"],"driversLicense":true,"currentSalary":95000,"compCurrency":"gbp",
		"gpa":3.7,"raceEthnicity":"Prefer not to say"}`, handler.handlePutApplicantProfile)
	if rec.Code != http.StatusOK {
		t.Fatalf("put profile = %d %s", rec.Code, rec.Body)
	}
	got, err := repo.GetApplicantProfile(ctx, profileID)
	if err != nil || got == nil {
		t.Fatalf("get profile = %v, %v", got, err)
	}
	if got.City != "London" || got.DateOfBirth != "1990-05-01" || got.CompCurrency != "GBP" || got.CurrentSalary == nil ||
		*got.CurrentSalary != 95000 || got.GPAScale == nil || *got.GPAScale != 4 || got.DriversLicense == nil || !*got.DriversLicense ||
		len(got.AuthorizedCountries) != 1 || got.RaceEthnicity != "Prefer not to say" {
		t.Fatalf("profile = %+v", got)
	}

	// A client that does not know the new fields keeps them.
	if rec = put("/api/jobs/applicant-profile", `{"fullName":"Ada King"}`, handler.handlePutApplicantProfile); rec.Code != http.StatusOK {
		t.Fatalf("legacy put = %d %s", rec.Code, rec.Body)
	}
	if got, _ = repo.GetApplicantProfile(ctx, profileID); got.FullName != "Ada King" || got.City != "London" || got.DateOfBirth != "1990-05-01" {
		t.Fatalf("legacy put lost fields: %+v", got)
	}
	if rec = put("/api/jobs/applicant-profile", `{"dateOfBirth":"2024-01-01"}`, handler.handlePutApplicantProfile); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad date = %d", rec.Code)
	}

	// Photo: sniffed type, read back, flagged on the profile, removable.
	png := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte{0}, 32)...)
	rec = httptest.NewRecorder()
	handler.handlePutApplicantPhoto(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/applicant-profile/photo", bytes.NewReader(png)))
	if rec.Code != http.StatusOK {
		t.Fatalf("put photo = %d %s", rec.Code, rec.Body)
	}
	rec = httptest.NewRecorder()
	handler.handlePutApplicantPhoto(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/applicant-profile/photo", bytes.NewBufferString("<svg/>")))
	if rec.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("svg photo = %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	handler.handleGetApplicantPhoto(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/applicant-profile/photo", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/png" || !bytes.Equal(rec.Body.Bytes(), png) {
		t.Fatalf("get photo = %d %s", rec.Code, rec.Header().Get("Content-Type"))
	}
	if got, _ = repo.GetApplicantProfile(ctx, profileID); !got.HasPhoto {
		t.Fatal("profile does not report the photo")
	}
	rec = httptest.NewRecorder()
	handler.handleDeleteApplicantPhoto(rec, httptest.NewRequest(http.MethodDelete, "/api/jobs/applicant-profile/photo", nil))
	if got, _ = repo.GetApplicantProfile(ctx, profileID); rec.Code != http.StatusNoContent || got.HasPhoto {
		t.Fatalf("delete photo = %d, hasPhoto %v", rec.Code, got.HasPhoto)
	}

	// Apply preferences: places with modes, radius and pay floor.
	rec = put("/api/jobs/apply-preferences", `{
		"titles":["Engineer"],"remotePref":"any","matchFloor":60,"dailyCap":5,
		"experienceLevels":["senior","staff"],"jobTypes":["full_time"],"industries":["Fintech"],
		"locationPrefs":[{"name":"London","modes":["hybrid","on_site"],"lat":51.5,"lng":-0.12},{"name":"UK","modes":["remote"]}],
		"radiusKm":40,"minSalary":90000,"salaryCurrency":"GBP"}`, handler.handlePutApplyPreferences)
	if rec.Code != http.StatusOK {
		t.Fatalf("put prefs = %d %s", rec.Code, rec.Body)
	}
	prefs, err := repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		t.Fatal(err)
	}
	if len(prefs.ExperienceLevels) != 2 || len(prefs.LocationPrefs) != 2 || prefs.LocationPrefs[0].Lat == nil ||
		len(prefs.Locations) != 2 || prefs.Locations[1] != "UK" || prefs.RadiusKm == nil || *prefs.RadiusKm != 40 ||
		prefs.MinSalary == nil || prefs.SalaryCurrency != "GBP" {
		t.Fatalf("prefs = %+v", prefs)
	}
	// A save that omits the places keeps them, with their modes.
	if rec = put("/api/jobs/apply-preferences", `{"titles":["Engineer"],"remotePref":"any","matchFloor":60,"dailyCap":5}`,
		handler.handlePutApplyPreferences); rec.Code != http.StatusOK {
		t.Fatalf("partial prefs = %d %s", rec.Code, rec.Body)
	}
	prefs, _ = repo.GetApplyPreferences(ctx, profileID)
	if len(prefs.LocationPrefs) != 2 || len(prefs.LocationPrefs[0].Modes) != 2 || len(prefs.JobTypes) != 1 || prefs.MinSalary == nil {
		t.Fatalf("partial prefs = %+v", prefs)
	}
	var out struct {
		Preferences ApplyPreferences `json:"preferences"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || len(out.Preferences.LocationPrefs) != 2 {
		t.Fatalf("response = %s", rec.Body)
	}
}
