package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type fakeOfferShareStore struct {
	Store
	created     OfferShare
	shares      []OfferShare
	activeCount int
	viewCounted int
	pub         *PublicOfferShare
	revoked     bool
}

func (f *fakeOfferShareStore) CreateOfferShare(_ context.Context, _, slug, title string, snapshot json.RawMessage, expiresAt time.Time) (OfferShare, error) {
	f.created = OfferShare{ID: "share-1", Slug: slug, Title: title, Snapshot: snapshot, ExpiresAt: expiresAt, CreatedAt: time.Now().UTC()}
	return f.created, nil
}

func (f *fakeOfferShareStore) CountActiveOfferShares(_ context.Context, _ string) (int, error) {
	return f.activeCount, nil
}

func (f *fakeOfferShareStore) ListOfferShares(_ context.Context, _ string, _ int) ([]OfferShare, error) {
	return f.shares, nil
}

func (f *fakeOfferShareStore) RevokeOfferShare(_ context.Context, _, _ string) (bool, error) {
	return f.revoked, nil
}

func (f *fakeOfferShareStore) GetPublicOfferShare(_ context.Context, _ string) (*PublicOfferShare, error) {
	return f.pub, nil
}

func (f *fakeOfferShareStore) CountOfferShareView(_ context.Context, _ string) error {
	f.viewCounted++
	return nil
}

type offerShareOwnerProfiles struct {
	profiles map[string]*profile.Profile
}

func (p offerShareOwnerProfiles) ProfileByID(_ context.Context, id string) (*profile.Profile, error) {
	return p.profiles[id], nil
}

func (p offerShareOwnerProfiles) GetOpenAIKeyForProfile(_ context.Context, _ string) (string, bool, error) {
	return "", false, nil
}

func TestOfferShareRoutes(t *testing.T) {
	t.Parallel()
	if !IsPublicRoute(publicOfferShareRoute) {
		t.Fatal("publicOfferShareRoute must be marked public")
	}
	owner := proProfile()
	store := &fakeOfferShareStore{
		pub: &PublicOfferShare{
			OwnerID:   owner.ID,
			Title:     "Staff Offer Comparison",
			Snapshot:  json.RawMessage(`{"offers":[{"company":"Acme","base":200000}]}`),
			ExpiresAt: time.Now().Add(24 * time.Hour),
		},
		revoked: true,
	}
	profiles := offerShareOwnerProfiles{profiles: map[string]*profile.Profile{owner.ID: owner}}
	h := newTestHandler(store, fakeAuth{p: owner}, nil, profiles, nil, nil)
	mux := http.NewServeMux()
	h.registerNextLevelRoutes(mux)

	body := bytes.NewBufferString(`{"title":"Staff Offer Comparison","expiresInDays":14,"snapshot":{"offers":[{"company":"Acme","base":200000}]}}`)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/offer-shares", body)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status = %d body=%s", rec.Code, rec.Body.String())
	}
	if len(store.created.Slug) < 16 {
		t.Fatalf("slug too short: %q", store.created.Slug)
	}

	// Repeated GETs from the same IP increment view count once within the deduplication window.
	for range 2 {
		pubReq := httptest.NewRequest(http.MethodGet, "/api/public/offer-shares/"+store.created.Slug, nil)
		pubReq.RemoteAddr = "198.51.100.10:12345"
		pubRec := httptest.NewRecorder()
		mux.ServeHTTP(pubRec, pubReq)
		if pubRec.Code != http.StatusOK {
			t.Fatalf("public status = %d body=%s", pubRec.Code, pubRec.Body.String())
		}
		if pubRec.Header().Get("X-Robots-Tag") != "noindex, nofollow" {
			t.Fatalf("missing noindex header: %q", pubRec.Header().Get("X-Robots-Tag"))
		}
	}
	if store.viewCounted != 1 {
		t.Fatalf("same-IP viewCounted = %d, want 1", store.viewCounted)
	}

	// A different visitor IP increments the counter; preview=1 does not.
	previewReq := httptest.NewRequest(http.MethodGet, "/api/public/offer-shares/"+store.created.Slug+"?preview=1", nil)
	previewReq.RemoteAddr = "198.51.100.11:12345"
	mux.ServeHTTP(httptest.NewRecorder(), previewReq)
	if store.viewCounted != 1 {
		t.Fatalf("preview viewCounted = %d, want 1", store.viewCounted)
	}
	otherIPReq := httptest.NewRequest(http.MethodGet, "/api/public/offer-shares/"+store.created.Slug, nil)
	otherIPReq.RemoteAddr = "198.51.100.11:12345"
	mux.ServeHTTP(httptest.NewRecorder(), otherIPReq)
	if store.viewCounted != 2 {
		t.Fatalf("distinct-IP viewCounted = %d, want 2", store.viewCounted)
	}

	delReq := httptest.NewRequest(http.MethodDelete, "/api/jobs/offer-shares/share-1", nil)
	delRec := httptest.NewRecorder()
	mux.ServeHTTP(delRec, delReq)
	if delRec.Code != http.StatusNoContent {
		t.Fatalf("revoke status = %d", delRec.Code)
	}
}

func TestOfferShareHardeningOwnerSuspensionCapAndSchema(t *testing.T) {
	t.Parallel()
	owner := proProfile()
	suspended := proProfile()
	suspended.AccountStatus = "suspended"

	store := &fakeOfferShareStore{
		pub: &PublicOfferShare{
			OwnerID:   owner.ID,
			Title:     "Suspended Share",
			Snapshot:  json.RawMessage(`{"offers":[{"name":"Acme"}]}`),
			ExpiresAt: time.Now().Add(24 * time.Hour),
		},
	}
	profiles := offerShareOwnerProfiles{profiles: map[string]*profile.Profile{owner.ID: suspended}}
	h := newTestHandler(store, fakeAuth{p: owner}, nil, profiles, nil, nil)
	mux := http.NewServeMux()
	h.registerNextLevelRoutes(mux)

	req := httptest.NewRequest(http.MethodGet, "/api/public/offer-shares/abcdefghijklmnop", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("suspended owner status = %d, want 404", rec.Code)
	}
	if store.viewCounted != 0 {
		t.Fatalf("suspended owner viewCounted = %d, want 0", store.viewCounted)
	}

	// Reject arbitrary non-offer-snapshot JSON objects.
	badSnap := bytes.NewBufferString(`{"title":"Junk","snapshot":{"arbitrary":"payload"}}`)
	badReq := httptest.NewRequest(http.MethodPost, "/api/jobs/offer-shares", badSnap)
	badRec := httptest.NewRecorder()
	mux.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("invalid snapshot status = %d, want 400", badRec.Code)
	}

	// Enforce per-owner active link cap.
	store.activeCount = maxActiveOfferShares
	capBody := bytes.NewBufferString(`{"title":"Over cap","snapshot":{"currency":"USD","offers":[{"name":"Acme","base":150000}]}}`)
	capReq := httptest.NewRequest(http.MethodPost, "/api/jobs/offer-shares", capBody)
	capRec := httptest.NewRecorder()
	mux.ServeHTTP(capRec, capReq)
	if capRec.Code != http.StatusTooManyRequests {
		t.Fatalf("active cap status = %d, want 429; %s", capRec.Code, capRec.Body.String())
	}
	_ = errors.New
}
