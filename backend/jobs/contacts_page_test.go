package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"
)

// pagedContactStore serves contacts a page at a time, as the repository does.
type pagedContactStore struct {
	fakeContactStore
	pageCalls             []int
	pageFilter            [2]string
	countFilter           [2]string
	openApps              []NetworkApplicationMatch
	listContactsWasCalled bool
}

func (s *pagedContactStore) ListContacts(context.Context, string, string, string) ([]Contact, error) {
	s.listContactsWasCalled = true
	return s.contacts, nil
}

func (s *pagedContactStore) ListContactsPage(_ context.Context, _, companyID, applicationID string, limit, offset int) ([]Contact, error) {
	s.pageCalls = append(s.pageCalls, limit, offset)
	s.pageFilter = [2]string{companyID, applicationID}
	return pageSlice(s.contacts, limit, offset), nil
}

func (s *pagedContactStore) CountContacts(_ context.Context, _, companyID, applicationID string) (int, error) {
	s.countFilter = [2]string{companyID, applicationID}
	return len(s.contacts), nil
}

func (s *pagedContactStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return nil, nil
}

func (s *pagedContactStore) ListContactTouchSummary(context.Context, string) (map[string]contactTouchAgg, error) {
	return map[string]contactTouchAgg{}, nil
}

func (s *pagedContactStore) ListOpenApplicationsForNetwork(context.Context, string) ([]NetworkApplicationMatch, error) {
	return s.openApps, nil
}

func numberedContacts(n int) []Contact {
	out := make([]Contact, n)
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	for i := range out {
		out[i] = Contact{
			ID:          fmt.Sprintf("c%03d", i),
			FullName:    fmt.Sprintf("Person %03d", i),
			CompanyName: []string{"Acme", "Globex", "Initech"}[i%3],
			UpdatedAt:   base.Add(-time.Duration(i) * time.Hour),
		}
	}
	return out
}

type contactPageBody struct {
	Contacts []Contact `json:"contacts"`
	Total    int       `json:"total"`
	Limit    int       `json:"limit"`
	Offset   int       `json:"offset"`
}

func getContactsPage(t *testing.T, h *Handler, query string) (int, contactPageBody) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.handleListContacts(rec, httptest.NewRequest("GET", "/api/jobs/contacts?"+query, nil))
	var body contactPageBody
	if rec.Code == 200 {
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode: %v (%s)", err, rec.Body.String())
		}
	}
	return rec.Code, body
}

func TestListContactsPagesWithTotal(t *testing.T) {
	store := &pagedContactStore{fakeContactStore: fakeContactStore{contacts: numberedContacts(260)}}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	code, body := getContactsPage(t, h, "")
	if code != 200 || len(body.Contacts) != 50 || body.Total != 260 || body.Limit != 50 || body.Offset != 0 {
		t.Fatalf("default page: code=%d len=%d total=%d limit=%d offset=%d", code, len(body.Contacts), body.Total, body.Limit, body.Offset)
	}

	code, body = getContactsPage(t, h, "limit=1000&offset=100")
	if code != 200 || len(body.Contacts) != 160 || body.Limit != 200 || body.Offset != 100 || body.Contacts[0].ID != "c100" {
		t.Fatalf("clamped page: code=%d len=%d limit=%d offset=%d", code, len(body.Contacts), body.Limit, body.Offset)
	}
	if got := store.pageCalls[len(store.pageCalls)-2:]; got[0] != 200 || got[1] != 100 {
		t.Fatalf("store asked for limit/offset %v, want [200 100]", got)
	}
	if store.listContactsWasCalled {
		t.Fatal("a paged store must not be read through the capped ListContacts")
	}

	appID := "44444444-4444-4444-4444-444444444444"
	if code, _ = getContactsPage(t, h, "applicationId="+appID); code != 200 || store.pageFilter[1] != appID || store.countFilter[1] != appID {
		t.Fatalf("filtered page: code=%d page=%v count=%v", code, store.pageFilter, store.countFilter)
	}

	for _, bad := range []string{"limit=0", "limit=x", "offset=-1", "offset=9999999"} {
		if code, _ := getContactsPage(t, h, bad); code != 400 {
			t.Fatalf("%s: code=%d, want 400", bad, code)
		}
	}
}

func TestListContactsSlicesAStoreWithoutPaging(t *testing.T) {
	h := &Handler{repo: &fakeContactStore{contacts: numberedContacts(7)}, auth: fakeAuthAllowing("p1")}
	code, body := getContactsPage(t, h, "limit=5&offset=5")
	if code != 200 || len(body.Contacts) != 2 || body.Total != 7 || body.Contacts[0].ID != "c005" {
		t.Fatalf("code=%d len=%d total=%d", code, len(body.Contacts), body.Total)
	}
}

type networkPageBody struct {
	Contacts           []NetworkContactOverview `json:"contacts"`
	Total              int                      `json:"total"`
	Limit              int                      `json:"limit"`
	Offset             int                      `json:"offset"`
	ContactCount       int                      `json:"contactCount"`
	WarmReferralCount  int                      `json:"warmReferralCount"`
	NeedsOutreachCount int                      `json:"needsOutreachCount"`
	Companies          []NetworkCompanyCount    `json:"companies"`
	Truncated          bool                     `json:"truncated"`
}

func getNetworkPage(t *testing.T, h *Handler, query string) (int, networkPageBody) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.handleNetworkOverview(rec, httptest.NewRequest("GET", "/api/jobs/network/overview?"+query, nil))
	var body networkPageBody
	if rec.Code == 200 {
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode: %v (%s)", err, rec.Body.String())
		}
	}
	return rec.Code, body
}

// The overview used to stop at 500 contacts without saying so; it now ranks
// every contact and serves them a page at a time, with the total.
func TestNetworkOverviewPagesPastFiveHundredContacts(t *testing.T) {
	store := &pagedContactStore{
		fakeContactStore: fakeContactStore{contacts: numberedContacts(620)},
		openApps:         []NetworkApplicationMatch{{ApplicationID: "a1", Title: "Engineer", Company: "Globex Inc", Status: "applied"}},
	}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	code, first := getNetworkPage(t, h, "")
	if code != 200 || len(first.Contacts) != 50 || first.Total != 620 || first.ContactCount != 620 || first.Truncated {
		t.Fatalf("first page: code=%d len=%d total=%d all=%d truncated=%v", code, len(first.Contacts), first.Total, first.ContactCount, first.Truncated)
	}
	if first.WarmReferralCount != 207 || len(first.Contacts[0].MatchingApplications) == 0 {
		t.Fatalf("warm=%d, first row matches=%d: warm contacts must rank first across all pages", first.WarmReferralCount, len(first.Contacts[0].MatchingApplications))
	}
	if len(first.Companies) != 3 || first.Companies[0] != (NetworkCompanyCount{Name: "Acme", Contacts: 207}) {
		t.Fatalf("companies = %+v", first.Companies)
	}

	code, last := getNetworkPage(t, h, "limit=200&offset=600")
	if code != 200 || len(last.Contacts) != 20 || last.Limit != 200 || last.Offset != 600 {
		t.Fatalf("last page: code=%d len=%d limit=%d offset=%d", code, len(last.Contacts), last.Limit, last.Offset)
	}

	code, warm := getNetworkPage(t, h, "filter=warm&q=person%2000")
	if code != 200 || warm.Total != 3 || warm.ContactCount != 620 || warm.WarmReferralCount != 207 {
		t.Fatalf("warm search: code=%d total=%d all=%d warm=%d", code, warm.Total, warm.ContactCount, warm.WarmReferralCount)
	}
	for _, c := range warm.Contacts {
		if c.CompanyName != "Globex" {
			t.Fatalf("warm filter returned %s at %s", c.FullName, c.CompanyName)
		}
	}

	for _, bad := range []string{"filter=cold", "limit=-3", "offset=nope"} {
		if code, _ := getNetworkPage(t, h, bad); code != 400 {
			t.Fatalf("%s: code=%d, want 400", bad, code)
		}
	}
}

func TestNetworkOverviewSaysWhenItHitsItsBound(t *testing.T) {
	store := &pagedContactStore{fakeContactStore: fakeContactStore{contacts: numberedContacts(maxNetworkContacts + 3)}}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}
	code, body := getNetworkPage(t, h, "limit=1")
	if code != 200 || !body.Truncated || body.ContactCount != maxNetworkContacts || body.Total != maxNetworkContacts {
		t.Fatalf("code=%d truncated=%v all=%d total=%d", code, body.Truncated, body.ContactCount, body.Total)
	}
	if store.pageCalls[0] != maxNetworkContacts+1 || store.pageCalls[1] != 0 {
		t.Fatalf("overview read limit/offset %v, want one read of %d", store.pageCalls, maxNetworkContacts+1)
	}
}
