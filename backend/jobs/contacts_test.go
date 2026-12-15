package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestNormalizeRelationship(t *testing.T) {
	if normalizeRelationship("Recruiter") != "recruiter" {
		t.Errorf("case not normalized")
	}
	if normalizeRelationship("nonsense") != "unknown" {
		t.Errorf("invalid relationship should fall back to unknown")
	}
	if normalizeRelationship("hiring_manager") != "hiring_manager" {
		t.Errorf("valid relationship rejected")
	}
}

// fakeContactStore implements Store (embedded) + contactStore for handler tests.
type fakeContactStore struct {
	Store
	dueCalls        int
	appFollowUpsFor string
	contacts        []Contact
	duplicate       *Contact
	dupErr          error
	existing        *Contact
	updated         *ContactInput
	created         int
}

func (s *fakeContactStore) CreateContact(ctx context.Context, in ContactInput) (Contact, error) {
	s.created++
	c := Contact{ID: "new-contact", FullName: in.FullName, Email: in.Email, CompanyName: in.CompanyName, Relationship: in.Relationship, Source: in.Source}
	s.contacts = append(s.contacts, c)
	return c, nil
}
func (s *fakeContactStore) GetContact(ctx context.Context, id, profileID string) (*Contact, error) {
	return s.existing, nil
}
func (s *fakeContactStore) FindContactDuplicate(ctx context.Context, profileID, email, linkedin string) (*Contact, error) {
	return s.duplicate, s.dupErr
}
func (s *fakeContactStore) ListContacts(ctx context.Context, profileID, companyID, applicationID string) ([]Contact, error) {
	return s.contacts, nil
}
func (s *fakeContactStore) UpdateContact(ctx context.Context, in ContactInput) (*Contact, error) {
	s.updated = &in
	c := Contact{ID: in.ID, CompanyID: in.CompanyID, CompanyName: in.CompanyName, FullName: in.FullName, Role: in.Role, Email: in.Email, LinkedInURL: in.LinkedInURL, Relationship: in.Relationship, Notes: in.Notes}
	return &c, nil
}
func (s *fakeContactStore) DeleteContact(ctx context.Context, id, profileID string) (bool, error) {
	return true, nil
}
func (s *fakeContactStore) AttachContact(ctx context.Context, profileID, applicationID, contactID string) (bool, error) {
	return true, nil
}
func (s *fakeContactStore) DetachContact(ctx context.Context, profileID, applicationID, contactID string) (bool, error) {
	return true, nil
}
func (s *fakeContactStore) CreateContactTouch(ctx context.Context, in ContactTouchInput) (*ContactTouch, error) {
	return &ContactTouch{ID: 1, ContactID: in.ContactID}, nil
}
func (s *fakeContactStore) ListContactTouches(ctx context.Context, profileID, contactID string) ([]ContactTouch, error) {
	return nil, nil
}
func (s *fakeContactStore) ListDueFollowUps(ctx context.Context, profileID string, now time.Time) ([]FollowUp, error) {
	s.dueCalls++
	return nil, nil
}
func (s *fakeContactStore) ListApplicationFollowUps(ctx context.Context, profileID, applicationID string) ([]FollowUp, error) {
	s.appFollowUpsFor = applicationID
	return []FollowUp{{ID: 7, ApplicationID: applicationID, FollowUpAt: time.Now().Add(48 * time.Hour)}}, nil
}

// A card asking for one application's follow-ups gets the upcoming ones too
// (not just those already due), and a bad id is rejected.
func TestListFollowUpsScopedToApplication(t *testing.T) {
	store := &fakeContactStore{}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}
	appID := "44444444-4444-4444-4444-444444444444"

	rec := httptest.NewRecorder()
	h.handleListFollowUps(rec, httptest.NewRequest("GET", "/api/jobs/follow-ups?applicationId="+appID, nil))
	if rec.Code != 200 {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if store.appFollowUpsFor != appID || store.dueCalls != 0 {
		t.Fatalf("scoped request used app=%q due=%d", store.appFollowUpsFor, store.dueCalls)
	}
	var body struct {
		FollowUps []FollowUp `json:"followUps"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || len(body.FollowUps) != 1 {
		t.Fatalf("followUps = %+v, err = %v", body.FollowUps, err)
	}

	rec = httptest.NewRecorder()
	h.handleListFollowUps(rec, httptest.NewRequest("GET", "/api/jobs/follow-ups", nil))
	if rec.Code != 200 || store.dueCalls != 1 {
		t.Fatalf("unscoped: status = %d, dueCalls = %d", rec.Code, store.dueCalls)
	}

	rec = httptest.NewRecorder()
	h.handleListFollowUps(rec, httptest.NewRequest("GET", "/api/jobs/follow-ups?applicationId=nope", nil))
	if rec.Code != 400 {
		t.Fatalf("bad id status = %d", rec.Code)
	}
}

// Creating a contact whose email matches an existing one returns the existing
// contact and does not create a second.
func TestCreateContactDedupe(t *testing.T) {
	store := &fakeContactStore{duplicate: &Contact{ID: "existing", Email: "ada@x.io"}}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	body, _ := json.Marshal(map[string]string{"fullName": "Ada Lovelace", "email": "ada@x.io"})
	req := httptest.NewRequest("POST", "/api/jobs/contacts", strings.NewReader(string(body)))
	rec := httptest.NewRecorder()
	h.handleCreateContact(rec, req)

	if rec.Code != 200 {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if store.created != 0 {
		t.Errorf("dedupe failed: a second contact was created")
	}
	var resp struct {
		Contact Contact `json:"contact"`
		Deduped bool    `json:"deduped"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resp)
	if !resp.Deduped || resp.Contact.ID != "existing" {
		t.Errorf("expected the existing contact returned deduped, got %+v", resp)
	}
}

func TestCreateContactCreatesWhenNoDuplicate(t *testing.T) {
	store := &fakeContactStore{duplicate: nil}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	body, _ := json.Marshal(map[string]string{"fullName": "Grace Hopper", "email": "grace@x.io", "relationship": "referral"})
	req := httptest.NewRequest("POST", "/api/jobs/contacts", strings.NewReader(string(body)))
	rec := httptest.NewRecorder()
	h.handleCreateContact(rec, req)

	if rec.Code != 201 {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if store.created != 1 {
		t.Errorf("expected one contact created, got %d", store.created)
	}
}

// A transient dedupe-lookup failure must surface as a 500, not fall through
// and create a duplicate contact.
func TestCreateContactDedupeLookupErrorReturns500(t *testing.T) {
	store := &fakeContactStore{dupErr: errors.New("db down")}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	body, _ := json.Marshal(map[string]string{"fullName": "Ada Lovelace", "email": "ada@x.io"})
	req := httptest.NewRequest("POST", "/api/jobs/contacts", strings.NewReader(string(body)))
	rec := httptest.NewRecorder()
	h.handleCreateContact(rec, req)

	if rec.Code != 500 {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if store.created != 0 {
		t.Errorf("contact created despite failed dedupe lookup")
	}
}

func TestUpdateContactPreservesOmittedFields(t *testing.T) {
	store := &fakeContactStore{existing: &Contact{
		ID: "c1", FullName: "Ada Lovelace", Role: "Engineer", Email: "ada@x.io",
		LinkedInURL: "https://linkedin.com/in/ada", Relationship: "recruiter", Notes: "met at conf",
	}}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	body, _ := json.Marshal(map[string]string{"fullName": "Ada King"})
	req := httptest.NewRequest("PATCH", "/api/jobs/contacts/c1", strings.NewReader(string(body)))
	req.SetPathValue("id", "c1")
	rec := httptest.NewRecorder()
	h.handleUpdateContact(rec, req)

	if rec.Code != 200 {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if store.updated == nil {
		t.Fatal("UpdateContact not called")
	}
	if store.updated.FullName != "Ada King" {
		t.Errorf("fullName = %q, want %q", store.updated.FullName, "Ada King")
	}
	if store.updated.Email != "ada@x.io" || store.updated.Role != "Engineer" || store.updated.Notes != "met at conf" || store.updated.LinkedInURL != "https://linkedin.com/in/ada" || store.updated.Relationship != "recruiter" {
		t.Errorf("omitted fields not preserved: %+v", store.updated)
	}
}

func TestUpdateContactClearsExplicitEmptyFields(t *testing.T) {
	store := &fakeContactStore{existing: &Contact{
		ID: "c1", FullName: "Ada Lovelace", Role: "Engineer", Email: "ada@x.io", Notes: "met at conf",
	}}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}

	body, _ := json.Marshal(map[string]string{"email": "", "notes": ""})
	req := httptest.NewRequest("PATCH", "/api/jobs/contacts/c1", strings.NewReader(string(body)))
	req.SetPathValue("id", "c1")
	rec := httptest.NewRecorder()
	h.handleUpdateContact(rec, req)

	if rec.Code != 200 {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if store.updated == nil {
		t.Fatal("UpdateContact not called")
	}
	if store.updated.Email != "" || store.updated.Notes != "" {
		t.Errorf("explicit \"\" did not clear fields: email=%q notes=%q", store.updated.Email, store.updated.Notes)
	}
	if store.updated.FullName != "Ada Lovelace" || store.updated.Role != "Engineer" {
		t.Errorf("omitted fields not preserved: %+v", store.updated)
	}
}

func TestCreateContactRequiresName(t *testing.T) {
	store := &fakeContactStore{}
	h := &Handler{repo: store, auth: fakeAuthAllowing("p1")}
	body, _ := json.Marshal(map[string]string{"email": "x@y.io"})
	req := httptest.NewRequest("POST", "/api/jobs/contacts", strings.NewReader(string(body)))
	rec := httptest.NewRecorder()
	h.handleCreateContact(rec, req)
	if rec.Code != 400 {
		t.Errorf("expected 400 for missing fullName, got %d", rec.Code)
	}
}

type missingAttachContactStore struct {
	fakeContactStore
}

func (s *missingAttachContactStore) AttachContact(context.Context, string, string, string) (bool, error) {
	return false, nil
}
func (s *missingAttachContactStore) DetachContact(context.Context, string, string, string) (bool, error) {
	return false, nil
}

func TestApplicationContactsReturns404WhenNotAttachedOrDetached(t *testing.T) {
	h := &Handler{repo: &missingAttachContactStore{}, auth: fakeAuthAllowing("p1")}
	appID := "44444444-4444-4444-4444-444444444444"
	contactID := "55555555-5555-4555-8555-555555555555"

	req := httptest.NewRequest("POST", "/api/jobs/applications/"+appID+"/contacts", strings.NewReader(`{"contactId":"`+contactID+`"}`))
	req.SetPathValue("id", appID)
	rec := httptest.NewRecorder()
	h.handleApplicationContacts(rec, req)
	if rec.Code != 404 {
		t.Fatalf("attach missing status = %d, want 404; body=%s", rec.Code, rec.Body.String())
	}

	req2 := httptest.NewRequest("POST", "/api/jobs/applications/"+appID+"/contacts", strings.NewReader(`{"contactId":"`+contactID+`","action":"detach"}`))
	req2.SetPathValue("id", appID)
	rec2 := httptest.NewRecorder()
	h.handleApplicationContacts(rec2, req2)
	if rec2.Code != 404 {
		t.Fatalf("detach missing status = %d, want 404; body=%s", rec2.Code, rec2.Body.String())
	}
}
