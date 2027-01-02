package jobs

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/clientip"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/ttlcache"
)

const (
	publicOfferShareRoute = "GET /api/public/offer-shares/{slug}"
	maxOfferShareBytes    = 64 * 1024
	defaultOfferShareDays = 30
	maxOfferShareDays     = 90
	maxOfferShareList     = 50
	maxActiveOfferShares  = 25
	maxOfferShareItems    = 10
	offerShareViewWindow  = 30 * time.Minute
	maxOfferShareViewKeys = 10000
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
	OwnerID   string          `json:"-"`
	Title     string          `json:"title"`
	Snapshot  json.RawMessage `json:"snapshot"`
	ExpiresAt time.Time       `json:"expiresAt"`
	CreatedAt time.Time       `json:"createdAt"`
}

type offerShareStore interface {
	CreateOfferShare(ctx context.Context, ownerID, slug, title string, snapshot json.RawMessage, expiresAt time.Time) (OfferShare, error)
	CountActiveOfferShares(ctx context.Context, ownerID string) (int, error)
	ListOfferShares(ctx context.Context, ownerID string, limit int) ([]OfferShare, error)
	RevokeOfferShare(ctx context.Context, ownerID, id string) (bool, error)
	GetPublicOfferShare(ctx context.Context, slug string) (*PublicOfferShare, error)
	CountOfferShareView(ctx context.Context, slug string) error
}

type offerShareOwnerLoader interface {
	ProfileByID(ctx context.Context, id string) (*jobcontract.Profile, error)
}

func (h *Handler) offerShareViewCache() *ttlcache.TTLCache[string, struct{}] {
	if h == nil {
		return ttlcache.New[string, struct{}](maxOfferShareViewKeys)
	}
	h.offerShareViewsMu.Lock()
	defer h.offerShareViewsMu.Unlock()
	if h.offerShareViews == nil {
		h.offerShareViews = ttlcache.New[string, struct{}](maxOfferShareViewKeys)
	}
	return h.offerShareViews
}

func firstOfferShareView(cache *ttlcache.TTLCache[string, struct{}], slug, addr string, now time.Time) bool {
	if cache == nil {
		return true
	}
	key := slug + "|" + addr
	if _, ok := cache.GetAt(now, key); ok {
		return false
	}
	cache.SetAt(now, key, struct{}{}, offerShareViewWindow)
	return true
}

func (h *Handler) offerShareOwnerActive(ctx context.Context, ownerID string) (bool, error) {
	loader, ok := h.profiles.(offerShareOwnerLoader)
	if !ok || strings.TrimSpace(ownerID) == "" {
		return false, nil
	}
	owner, err := loader.ProfileByID(ctx, ownerID)
	if err != nil {
		return false, err
	}
	if owner == nil || owner.IsAnonymous || owner.IsSuspended() {
		return false, nil
	}
	return true, nil
}

func validOfferShareSnapshot(raw json.RawMessage) bool {
	var snap struct {
		Currency string            `json:"currency"`
		Offers   []json.RawMessage `json:"offers"`
	}
	if err := json.Unmarshal(raw, &snap); err != nil {
		return false
	}
	if len(snap.Offers) == 0 || len(snap.Offers) > maxOfferShareItems {
		return false
	}
	if cur := strings.TrimSpace(snap.Currency); cur != "" {
		if len(cur) < 3 || len(cur) > 8 {
			return false
		}
		for _, ch := range cur {
			if !((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
				return false
			}
		}
	}
	for _, item := range snap.Offers {
		var row map[string]any
		if err := json.Unmarshal(item, &row); err != nil || row == nil {
			return false
		}
	}
	return true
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
	if !validOfferShareSnapshot(body.Snapshot) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Offer snapshot must include between 1 and 10 offers.")
		return
	}
	active, err := store.CountActiveOfferShares(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not verify active links")
		return
	}
	if active >= maxActiveOfferShares {
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "You can keep up to 25 active offer comparison links; revoke one first.")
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
	active, err := h.offerShareOwnerActive(r.Context(), share.OwnerID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !active {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "this offer snapshot has expired or been revoked")
		return
	}
	if r.URL.Query().Get("preview") != "1" && firstOfferShareView(h.offerShareViewCache(), slug, clientip.LimitKey(r), time.Now()) {
		if err := store.CountOfferShareView(r.Context(), slug); err != nil {
			slog.WarnContext(r.Context(), "jobs: offer share view count failed", "error", err)
		}
	}
	httputil.WriteJSON(w, http.StatusOK, share)
}
