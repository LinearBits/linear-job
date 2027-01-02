package resume

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode"

	"github.com/LinearBits/linear-bits/shared/clientip"
	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/ttlcache"
	"golang.org/x/text/unicode/norm"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/resumefocus"
)

// A résumé's private share link: anyone with /jobs/r/{slug} can read it while
// the owner keeps it on. It is separate from is_public, which lists the
// résumé in the signed-in directory.

// ResumeShare is the owner's view of a résumé's link.
type ResumeShare struct {
	Enabled                    bool   `json:"enabled"`
	Slug                       string `json:"slug,omitempty"`
	Path                       string `json:"path,omitempty"`
	Views                      int    `json:"views"`
	IncludeVerifiedCredentials bool   `json:"includeVerifiedCredentials"`
}

// SharedResume is what the public page shows.
type SharedResume struct {
	// OwnerID is whose entitlement keeps the link serving; never sent.
	OwnerID           string                   `json:"-"`
	Title             string                   `json:"title"`
	Mapping           json.RawMessage          `json:"mapping"`
	UpdatedAt         time.Time                `json:"updatedAt"`
	VerifiedPortfolio *VerifiedResumePortfolio `json:"verifiedPortfolio,omitempty"`
}

// shareStore is optional so handler fakes need not implement it.
type shareStore interface {
	GetResumeShare(ctx context.Context, resumeID, ownerID string) (ResumeShare, bool, error)
	SetResumeShare(ctx context.Context, resumeID, ownerID string, enabled bool, newSlug string, rotate bool) (ResumeShare, bool, error)
	GetSharedResume(ctx context.Context, slug string) (*SharedResume, error)
	CountResumeShareView(ctx context.Context, slug string) error
}

// shareSlugRe accepts "maya-okonkwo-k7m2..." and the bare codes older links use.
var shareSlugRe = regexp.MustCompile(`^(?:[a-z0-9]+-){0,8}[a-z0-9]{10,32}$`)

const (
	shareSlugAlphabet  = "abcdefghjkmnpqrstuvwxyz23456789"
	maxShareSlugLength = 80
	maxShareNameLength = 40
)

func validShareSlug(slug string) bool {
	return len(slug) <= maxShareSlugLength && shareSlugRe.MatchString(slug)
}

// newShareSlug puts the person's name in front of a random code. The name is
// for whoever reads the link; the code alone is what makes it unguessable.
func newShareSlug(name string) (string, error) {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, len(buf))
	for i, b := range buf {
		out[i] = shareSlugAlphabet[int(b)%len(shareSlugAlphabet)]
	}
	if readable := shareSlugName(name); readable != "" {
		return readable + "-" + string(out), nil
	}
	return string(out), nil
}

// shareSlugName is a name as link words: "Zoë O'Brien" becomes "zoe-obrien". A
// name with no Latin letters gives "", because a guessed romanisation can be
// wrong about someone's own name.
func shareSlugName(name string) string {
	var words []string
	length := 0
	for _, word := range strings.Fields(strings.ReplaceAll(name, "-", " ")) {
		var b strings.Builder
		for _, r := range norm.NFD.String(strings.ToLower(word)) {
			switch {
			case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
				b.WriteRune(r)
			case unicode.IsLetter(r):
				return ""
			}
		}
		if b.Len() == 0 {
			continue
		}
		if length += b.Len() + 1; length > maxShareNameLength || len(words) == 4 {
			break
		}
		words = append(words, b.String())
	}
	return strings.Join(words, "-")
}

// sharedName is the name a public résumé is published under.
func sharedName(mapping json.RawMessage) string {
	var m struct {
		Contact struct {
			Name string `json:"name"`
		} `json:"contact"`
	}
	_ = json.Unmarshal(mapping, &m)
	return strings.Join(strings.Fields(m.Contact.Name), " ")
}

func sharePath(slug string) string {
	if slug == "" {
		return ""
	}
	return "/jobs/r/" + slug
}

type impersonationState interface {
	IsImpersonating(context.Context) bool
}

func (h *Handler) impersonating(r *http.Request) bool {
	state, ok := h.auth.(impersonationState)
	return ok && state.IsImpersonating(r.Context())
}

func (h *Handler) shareStore(w http.ResponseWriter, r *http.Request) (shareStore, bool) {
	store, ok := h.repo.(shareStore)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "résumé links are not available")
	}
	return store, ok
}

func (h *Handler) handleGetResumeShare(w http.ResponseWriter, r *http.Request) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	store, ok := h.shareStore(w, r)
	if !ok {
		return
	}
	share, found, err := store.GetResumeShare(r.Context(), r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if ps, ok := h.repo.(verifiedPortfolioStore); ok {
		if include, perr := ps.GetResumeShareCredentialsPref(r.Context(), r.PathValue("id"), p.ID); perr == nil {
			share.IncludeVerifiedCredentials = include
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"share": share})
}

func (h *Handler) handlePutResumeShare(w http.ResponseWriter, r *http.Request) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	store, ok := h.shareStore(w, r)
	if !ok {
		return
	}
	var body struct {
		Enabled bool `json:"enabled"`
		// Rotate swaps in a new link, so the old one stops working.
		Rotate                     bool  `json:"rotate"`
		IncludeVerifiedCredentials *bool `json:"includeVerifiedCredentials"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4*1024)).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err, "invalid request body")
		return
	}
	// A public link keeps serving the member's résumé after an impersonation
	// ends, so an operator acting as them may switch it off but not on.
	if (body.Enabled || (body.IncludeVerifiedCredentials != nil && *body.IncludeVerifiedCredentials)) && h.impersonating(r) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "share links are turned on from the member's own session, not while impersonating")
		return
	}
	name := ""
	if body.Enabled {
		resume, err := h.repo.GetResumeForOwner(r.Context(), r.PathValue("id"), p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if resume == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		if name = sharedName(resume.Mapping); name == "" {
			httputil.WriteErrForRequest(w, r, http.StatusUnprocessableEntity, "resume_name_required",
				"Add your name to this résumé before you share it. The page is published under it.")
			return
		}
	}
	slug, err := newShareSlug(name)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not make a link")
		return
	}
	resumeID := r.PathValue("id")
	if body.IncludeVerifiedCredentials != nil {
		if atomic, ok := h.repo.(resumeShareAtomicStore); ok {
			share, found, err := atomic.SetResumeShareWithCredentialsPref(r.Context(), resumeID, p.ID, body.Enabled, slug, body.Rotate, *body.IncludeVerifiedCredentials)
			if err != nil {
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
				return
			}
			if !found {
				httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
				return
			}
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"share": share})
			return
		}
	}
	var (
		prevShare ResumeShare
		prevFound bool
		prevErr   error
	)
	ps, hasPortfolioStore := h.repo.(verifiedPortfolioStore)
	if hasPortfolioStore && body.IncludeVerifiedCredentials != nil {
		prevShare, prevFound, prevErr = store.GetResumeShare(r.Context(), resumeID, p.ID)
	}
	share, found, err := store.SetResumeShare(r.Context(), resumeID, p.ID, body.Enabled, slug, body.Rotate)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if hasPortfolioStore {
		if body.IncludeVerifiedCredentials != nil {
			saved, perr := ps.SetResumeShareCredentialsPref(r.Context(), resumeID, p.ID, *body.IncludeVerifiedCredentials)
			if perr != nil {
				if prevErr == nil && prevFound {
					rollbackCtx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
					if _, _, rerr := store.SetResumeShare(rollbackCtx, resumeID, p.ID, prevShare.Enabled, prevShare.Slug, prevShare.Slug != "" && prevShare.Slug != share.Slug); rerr != nil {
						slog.WarnContext(r.Context(), "resume: failed to roll back share state after credential preference error",
							"resume_id", resumeID, "error", rerr)
					}
					cancel()
				}
				httputil.LogAndWriteErrForRequest(w, r, perr, http.StatusInternalServerError, "could not save credential sharing preference")
				return
			}
			share.IncludeVerifiedCredentials = saved
		} else if include, perr := ps.GetResumeShareCredentialsPref(r.Context(), resumeID, p.ID); perr == nil {
			share.IncludeVerifiedCredentials = include
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"share": share})
}

const shareViewWindow = 30 * time.Minute

const maxShareViewKeys = 10000

func (h *Handler) shareViewCache() *ttlcache.TTLCache[string, struct{}] {
	if h == nil {
		return ttlcache.New[string, struct{}](maxShareViewKeys)
	}
	h.shareViewsMu.Lock()
	defer h.shareViewsMu.Unlock()
	if h.shareViews == nil {
		h.shareViews = ttlcache.New[string, struct{}](maxShareViewKeys)
	}
	return h.shareViews
}

func firstShareView(cache *ttlcache.TTLCache[string, struct{}], slug, addr string, now time.Time) bool {
	if cache == nil {
		return true
	}
	key := slug + "|" + addr
	if _, ok := cache.GetAt(now, key); ok {
		return false
	}
	cache.SetAt(now, key, struct{}{}, shareViewWindow)
	return true
}

// handlePublicResume serves a shared résumé to anyone with the link.
func (h *Handler) handlePublicResume(w http.ResponseWriter, r *http.Request) {
	slug := strings.ToLower(strings.TrimSpace(r.PathValue("slug")))
	if !validShareSlug(slug) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	store, ok := h.shareStore(w, r)
	if !ok {
		return
	}
	shared, err := store.GetSharedResume(r.Context(), slug)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if shared == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if entitled, err := h.shareOwnerEntitled(r.Context(), shared.OwnerID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	} else if !entitled {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if ps, ok := h.repo.(verifiedPortfolioStore); ok {
		// A failed read is a 500, not a résumé served without the proof its
		// owner chose to show.
		portfolio, err := ps.GetVerifiedResumePortfolioBySlug(r.Context(), slug)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		shared.VerifiedPortfolio = portfolio
	}
	if r.URL.Query().Get("preview") != "1" && firstShareView(h.shareViewCache(), slug, clientip.LimitKey(r), time.Now()) {
		// A lost view count must not cost the visitor the résumé.
		if err := store.CountResumeShareView(r.Context(), slug); err != nil {
			slog.WarnContext(r.Context(), "resume: share view count failed", "error", err)
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"resume": shared})
}

// shareOwnerLoader reads a share link's owner; the hub's profile store has it.
type shareOwnerLoader interface {
	ProfileByID(ctx context.Context, id string) (*profile.Profile, error)
}

// shareOwnerEntitled reports whether a shared résumé's owner still holds the
// résumé product, checked each time the link is served: an owner who lost it,
// was suspended or is gone no longer publishes through an old link. Without a
// way to read the owner the link stays closed.
func (h *Handler) shareOwnerEntitled(ctx context.Context, ownerID string) (bool, error) {
	loader, ok := h.profiles.(shareOwnerLoader)
	if !ok || strings.TrimSpace(ownerID) == "" {
		return false, nil
	}
	owner, err := loader.ProfileByID(ctx, ownerID)
	if err != nil {
		return false, err
	}
	if owner == nil || owner.IsSuspended() {
		return false, nil
	}
	code, _ := h.requireResumesAccess(ctx, owner)
	return code == 0, nil
}

// maxTranslateMappingBytes bounds the résumé sent for translation: the whole
// content goes into one prompt and comes back in one reply.
const maxTranslateMappingBytes = 200 << 10

// restoreTranslatedMetadata copies experience[].current from the original by
// position; a translation keeps the order, and the field is not translatable.
func restoreTranslatedMetadata(original, translated json.RawMessage) json.RawMessage {
	var from struct {
		Experience []struct {
			Current bool `json:"current"`
		} `json:"experience"`
	}
	if json.Unmarshal(original, &from) != nil {
		return translated
	}
	var out map[string]json.RawMessage
	if json.Unmarshal(translated, &out) != nil || out == nil {
		return translated
	}
	var items []map[string]json.RawMessage
	if json.Unmarshal(out["experience"], &items) != nil || len(items) != len(from.Experience) {
		return translated
	}
	changed := false
	for i, item := range items {
		if from.Experience[i].Current && item != nil {
			item["current"] = json.RawMessage("true")
			changed = true
		}
	}
	if !changed {
		return translated
	}
	encoded, err := json.Marshal(items)
	if err != nil {
		return translated
	}
	out["experience"] = encoded
	merged, err := json.Marshal(out)
	if err != nil {
		return translated
	}
	return merged
}

// translateLanguages are the languages a résumé can be translated into.
var translateLanguages = map[string]string{
	"es": "Spanish", "fr": "French", "de": "German", "pt": "Portuguese", "it": "Italian", "nl": "Dutch",
	"pl": "Polish", "ar": "Arabic", "hi": "Hindi", "zh": "Simplified Chinese", "ja": "Japanese",
	"ko": "Korean", "tr": "Turkish", "en": "English",
}

// handleTranslateResume saves a translated copy of a résumé as a variant.
func (h *Handler) handleTranslateResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireAIResumeAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	var body struct {
		Language string `json:"language"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4*1024)).Decode(&body); err != nil {
		writeJSONBodyErr(w, r, err, "invalid request body")
		return
	}
	language, ok := translateLanguages[strings.ToLower(strings.TrimSpace(body.Language))]
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "pick a supported language")
		return
	}
	resume, err := h.repo.GetResume(ctx, r.PathValue("id"))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	mapping := bytes.TrimSpace(resume.Mapping)
	if len(mapping) == 0 || string(mapping) == "null" || string(mapping) == "{}" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "resume mapping is empty")
		return
	}
	if len(mapping) > maxTranslateMappingBytes {
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "this résumé is too long to translate in one go; shorten it first")
		return
	}
	ai, err := h.resolveAIClient(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if ai == nil || !ai.Enabled() {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", errAINotConfigured)
		return
	}
	start := time.Now()
	translated, err := ai.TranslateResume(ctx, mapping, language)
	h.recordResumeAIUsage(ctx, p.ID, ai, start, err)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "translation failed")
		httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
		return
	}
	var check Mapping
	if json.Unmarshal(translated, &check) != nil || (check.Summary == "" && len(check.Experience) == 0 && len(check.Skills) == 0) {
		httputil.WriteErrForRequest(w, r, http.StatusBadGateway, "", "the translation came back empty; try again")
		return
	}
	// Only the content went out: the template, design, section titles and
	// order, hidden sections and current-role flags come back from the
	// original. Also preserve contact details and sanitize JSONB characters.
	translated = restoreTranslatedMetadata(mapping, mergePresentationMetadata(mapping, resumefocus.PreservePresentationMetadata(mapping, translated)))
	safeTranslated, safeErr := database.JSONBSafe(translated)
	if safeErr != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadGateway, "", "the translation returned invalid JSON; try again")
		return
	}
	translated = safeTranslated
	var variant *ResumeVariant
	meta := VariantMeta{
		BaseMapping: mapping,
		Provider:    ai.Provider(),
		Model:       ai.Model(),
	}
	if metaStore, ok := h.repo.(interface {
		CreateResumeVariantWithMeta(ctx context.Context, resumeID, ownerID, label, focus, targetRole, mode string, mapping json.RawMessage, job VariantJob, meta VariantMeta) (*ResumeVariant, error)
	}); ok {
		variant, err = metaStore.CreateResumeVariantWithMeta(ctx, resume.ID, p.ID, language+" translation", "", "", "ai", translated, VariantJob{}, meta)
	} else {
		variant, err = h.repo.CreateResumeVariant(ctx, resume.ID, p.ID, language+" translation", "", "", "ai", translated, VariantJob{})
	}
	if errors.Is(err, ErrVariantLimit) {
		writeVariantLimit(w, r)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"variant": variant, "language": language})
}

// publicResumeRoute serves a shared résumé to anyone holding the link.
const publicResumeRoute = "GET /api/public/resumes/{slug}"

// IsPublicRoute reports whether pattern is a route this package serves to
// visitors without an account, so the hub skips the preview audience on it.
func IsPublicRoute(pattern string) bool { return pattern == publicResumeRoute }
