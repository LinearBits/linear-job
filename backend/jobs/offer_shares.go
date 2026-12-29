package jobs

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const (
	publicOfferShareRoute = "GET /api/public/offer-shares/{slug}"
	maxOfferShareBytes    = 64 * 1024
	defaultOfferShareDays = 30
	maxOfferShareDays     = 90
	maxOfferShareList     = 50
)

// IsPublicRoute reports whether pattern is served unauthenticated by the jobs package.
func IsPublicRoute(pattern string) bool {
	return pattern == publicOfferShareRoute
}

// OfferShare is an owner-visible record of a read-only offer comparison share link.
type OfferShare struct {
	ID        string          `json:"id"`
	Slug      string          `json:"slug"`
	Title     string          `json:"title"`
	Snapshot  json.RawMessage `json:"snapshot"`
	ViewCount int             `json:"viewCount"`
	ExpiresAt time.Time       `json:"expiresAt"`
	RevokedAt *time.Time      `json:"revokedAt,omitempty"`
	CreatedAt time.Time       `json:"createdAt"`
}

// PublicOfferShare is the anonymous read-only view of an active offer comparison link.
type PublicOfferShare struct {
	Title     string          `json:"title"`
	Snapshot  json.RawMessage `json:"snapshot"`
	ExpiresAt time.Time       `json:"expiresAt"`
	CreatedAt time.Time       `json:"createdAt"`
}

type offerShareStore interface {
	CreateOfferShare(ctx context.Context, ownerID, slug, title string, snapshot json.RawMessage, expiresAt time.Time) (OfferShare, error)
	ListOfferShares(ctx context.Context, ownerID string, limit int) ([]OfferShare, error)
	RevokeOfferShare(ctx context.Context, ownerID, id string) (bool, error)
	GetPublicOfferShare(ctx context.Context, slug string) (*PublicOfferShare, error)
}

func (h *Handler) offerShares() (offerShareStore, bool) {
	store := h.storesView().offerShareStore
	return store, store != nil
}

func generateOfferShareSlug() (string, error) {
	buf := make([]byte, 18)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func (h *Handler) registerNextLevelRoutes(mux interface {
	HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request))
}) {
	mux.HandleFunc("POST /api/jobs/url-preview", h.handleURLPreview)
	mux.HandleFunc("GET /api/jobs/offer-shares", h.handleListOfferShares)
	mux.HandleFunc("POST /api/jobs/offer-shares", h.handleCreateOfferShare)
	mux.HandleFunc("DELETE /api/jobs/offer-shares/{id}", h.handleRevokeOfferShare)
	mux.HandleFunc(publicOfferShareRoute, h.handleGetPublicOfferShare)
}

func (h *Handler) handleCreateOfferShare(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offerShares()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "offer sharing unavailable")
		return
	}
	var body struct {
		Title         string          `json:"title"`
		Snapshot      json.RawMessage `json:"snapshot"`
		ExpiresInDays int             `json:"expiresInDays"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	title := strings.TrimSpace(body.Title)
	if utf8.RuneCountInString(title) > 140 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Keep the snapshot title under 140 characters.")
		return
	}
	if len(body.Snapshot) == 0 || len(body.Snapshot) > maxOfferShareBytes {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Offer snapshot is empty or too large.")
		return
	}
	var obj map[string]any
	if err := json.Unmarshal(body.Snapshot, &obj); err != nil || obj == nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Offer snapshot must be a JSON object.")
		return
	}
	days := body.ExpiresInDays
	if days <= 0 {
		days = defaultOfferShareDays
	}
	if days > maxOfferShareDays {
		days = maxOfferShareDays
	}
	slug, err := generateOfferShareSlug()
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not create share link")
		return
	}
	expiresAt := time.Now().UTC().Add(time.Duration(days) * 24 * time.Hour)
	created, err := store.CreateOfferShare(r.Context(), p.ID, slug, title, body.Snapshot, expiresAt)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not save share link")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"share": created})
}

func (h *Handler) handleListOfferShares(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offerShares()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "offer sharing unavailable")
		return
	}
	shares, err := store.ListOfferShares(r.Context(), p.ID, maxOfferShareList)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"shares": shares})
}

func (h *Handler) handleRevokeOfferShare(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offerShares()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "offer sharing unavailable")
		return
	}
	revoked, err := store.RevokeOfferShare(r.Context(), p.ID, strings.TrimSpace(r.PathValue("id")))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "revoke failed")
		return
	}
	if !revoked {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "share link not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) handleGetPublicOfferShare(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("Cache-Control", "no-store")
	store, ok := h.offerShares()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "offer sharing unavailable")
		return
	}
	slug := strings.TrimSpace(r.PathValue("slug"))
	if len(slug) < 16 || len(slug) > 64 {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "share link not found")
		return
	}
	share, err := store.GetPublicOfferShare(r.Context(), slug)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if share == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "this offer snapshot has expired or been revoked")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, share)
}
