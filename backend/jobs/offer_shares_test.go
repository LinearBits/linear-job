package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type fakeOfferShareStore struct {
	Store
	created OfferShare
	shares  []OfferShare
	pub     *PublicOfferShare
	revoked bool
}

func (f *fakeOfferShareStore) CreateOfferShare(_ context.Context, _, slug, title string, snapshot json.RawMessage, expiresAt time.Time) (OfferShare, error) {
	f.created = OfferShare{ID: "share-1", Slug: slug, Title: title, Snapshot: snapshot, ExpiresAt: expiresAt, CreatedAt: time.Now().UTC()}
	return f.created, nil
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

func TestOfferShareRoutes(t *testing.T) {
	t.Parallel()
	if !IsPublicRoute(publicOfferShareRoute) {
		t.Fatal("publicOfferShareRoute must be marked public")
	}
	store := &fakeOfferShareStore{
		pub: &PublicOfferShare{
			Title:     "Staff Offer Comparison",
			Snapshot:  json.RawMessage(`{"offers":[{"company":"Acme","base":200000}]}`),
			ExpiresAt: time.Now().Add(24 * time.Hour),
		},
		revoked: true,
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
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

	pubReq := httptest.NewRequest(http.MethodGet, "/api/public/offer-shares/"+store.created.Slug, nil)
	pubRec := httptest.NewRecorder()
	mux.ServeHTTP(pubRec, pubReq)
	if pubRec.Code != http.StatusOK {
		t.Fatalf("public status = %d body=%s", pubRec.Code, pubRec.Body.String())
	}
	if pubRec.Header().Get("X-Robots-Tag") != "noindex, nofollow" {
		t.Fatalf("missing noindex header: %q", pubRec.Header().Get("X-Robots-Tag"))
	}

	delReq := httptest.NewRequest(http.MethodDelete, "/api/jobs/offer-shares/share-1", nil)
	delRec := httptest.NewRecorder()
	mux.ServeHTTP(delRec, delReq)
	if delRec.Code != http.StatusNoContent {
		t.Fatalf("revoke status = %d", delRec.Code)
	}
}
