package resume

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/resumefocus"
	"github.com/LinearBits/linear-bits/shared/clientip"
	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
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

var shareSlugRe = regexp.MustCompile(`^[a-z0-9]{10,32}$`)

const shareSlugAlphabet = "abcdefghjkmnpqrstuvwxyz23456789"

func newShareSlug() (string, error) {
	buf := make([]byte, 12)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, len(buf))
	for i, b := range buf {
		out[i] = shareSlugAlphabet[int(b)%len(shareSlugAlphabet)]
	}
	return string(out), nil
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

func (h *Handler) shareStore(w http.ResponseWriter) (shareStore, bool) {
	store, ok := h.repo.(shareStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "résumé links are not available")
	}
	return store, ok
}

func (h *Handler) handleGetResumeShare(w http.ResponseWriter, r *http.Request) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	store, ok := h.shareStore(w)
	if !ok {
		return
	}
	share, found, err := store.GetResumeShare(r.Context(), r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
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
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	store, ok := h.shareStore(w)
	if !ok {
		return
	}
	var body struct {
		Enabled bool `json:"enabled"`
		// Rotate swaps in a new link, so the old one stops working.
		Rotate                     bool  `json:"rotate"`
		IncludeVerifiedCredentials *bool `json:"includeVerifiedCredentials"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4*1024)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	// A public link keeps serving the member's résumé after an impersonation
	// ends, so an operator acting as them may switch it off but not on.
	if (body.Enabled || (body.IncludeVerifiedCredentials != nil && *body.IncludeVerifiedCredentials)) && h.impersonating(r) {
		httputil.WriteErr(w, http.StatusForbidden, "share links are turned on from the member's own session, not while impersonating")
		return
	}
	slug, err := newShareSlug()
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "could not make a link")
		return
	}
	share, found, err := store.SetResumeShare(r.Context(), r.PathValue("id"), p.ID, body.Enabled, slug, body.Rotate)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if ps, ok := h.repo.(verifiedPortfolioStore); ok {
		if body.IncludeVerifiedCredentials != nil {
			saved, perr := ps.SetResumeShareCredentialsPref(r.Context(), r.PathValue("id"), p.ID, *body.IncludeVerifiedCredentials)
			if perr != nil {
				httputil.LogAndWriteErr(w, perr, http.StatusInternalServerError, "could not save credential sharing preference")
				return
			}
			share.IncludeVerifiedCredentials = saved
		} else if include, perr := ps.GetResumeShareCredentialsPref(r.Context(), r.PathValue("id"), p.ID); perr == nil {
			share.IncludeVerifiedCredentials = include
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"share": share})
}

// shareViews drops repeat opens of one link from one address within half an
// hour, so a refresh is not a new view.
var shareViews = struct {
	sync.Mutex
	seen map[string]time.Time
}{seen: map[string]time.Time{}}

const shareViewWindow = 30 * time.Minute

const maxShareViewKeys = 10000

func firstShareView(slug, addr string, now time.Time) bool {
	shareViews.Lock()
	defer shareViews.Unlock()
	if len(shareViews.seen) >= maxShareViewKeys {
		// Bounded: starting over costs at most a few double-counted refreshes.
		shareViews.seen = make(map[string]time.Time, 1024)
	}
	key := slug + "|" + addr
	if at, ok := shareViews.seen[key]; ok && now.Sub(at) < shareViewWindow {
		return false
	}
	shareViews.seen[key] = now
	return true
}

// handlePublicResume serves a shared résumé to anyone with the link.
func (h *Handler) handlePublicResume(w http.ResponseWriter, r *http.Request) {
	slug := strings.ToLower(strings.TrimSpace(r.PathValue("slug")))
	if !shareSlugRe.MatchString(slug) {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	store, ok := h.shareStore(w)
	if !ok {
		return
	}
	shared, err := store.GetSharedResume(r.Context(), slug)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if shared == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if entitled, err := h.shareOwnerEntitled(r.Context(), shared.OwnerID); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	} else if !entitled {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if ps, ok := h.repo.(verifiedPortfolioStore); ok {
		// A failed read is a 500, not a résumé served without the proof its
		// owner chose to show.
		portfolio, err := ps.GetVerifiedResumePortfolioBySlug(r.Context(), slug)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		shared.VerifiedPortfolio = portfolio
	}
	if r.URL.Query().Get("preview") != "1" && firstShareView(slug, clientip.LimitKey(r), time.Now()) {
		// A lost view count must not cost the visitor the résumé.
		if err := store.CountResumeShareView(r.Context(), slug); err != nil {
			slog.Warn("resume: share view count failed", "error", err)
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
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireAIResumeAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	var body struct {
		Language string `json:"language"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4*1024)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	language, ok := translateLanguages[strings.ToLower(strings.TrimSpace(body.Language))]
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "pick a supported language")
		return
	}
	resume, err := h.repo.GetResume(ctx, r.PathValue("id"))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	mapping := bytes.TrimSpace(resume.Mapping)
	if len(mapping) == 0 || string(mapping) == "null" || string(mapping) == "{}" {
		httputil.WriteErr(w, http.StatusBadRequest, "resume mapping is empty")
		return
	}
	if len(mapping) > maxTranslateMappingBytes {
		httputil.WriteErr(w, http.StatusRequestEntityTooLarge, "this résumé is too long to translate in one go; shorten it first")
		return
	}
	ai, err := h.resolveAIClient(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if ai == nil || !ai.Enabled() {
		httputil.WriteErr(w, http.StatusServiceUnavailable, errAINotConfigured)
		return
	}
	start := time.Now()
	translated, err := ai.TranslateResume(ctx, mapping, language)
	h.recordResumeAIUsage(ctx, p.ID, ai, start, err)
	if err != nil {
		status, msg := resumeopenai.ErrorResponse(err, "translation failed")
		httputil.LogAndWriteErr(w, err, status, msg)
		return
	}
	var check Mapping
	if json.Unmarshal(translated, &check) != nil || (check.Summary == "" && len(check.Experience) == 0 && len(check.Skills) == 0) {
		httputil.WriteErr(w, http.StatusBadGateway, "the translation came back empty; try again")
		return
	}
	// Only the content went out: the template, design, section titles and
	// order, hidden sections and current-role flags come back from the
	// original.
	translated = restoreTranslatedMetadata(mapping, resumefocus.PreservePresentationMetadata(mapping, translated))
	variant, err := h.repo.CreateResumeVariant(ctx, resume.ID, p.ID, language+" translation", "", "", "ai", translated, VariantJob{})
	if errors.Is(err, ErrVariantLimit) {
		writeVariantLimit(w)
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"variant": variant, "language": language})
}

// publicResumeRoute serves a shared résumé to anyone holding the link.
const publicResumeRoute = "GET /api/public/resumes/{slug}"

// IsPublicRoute reports whether pattern is a route this package serves to
// visitors without an account, so the hub skips the preview audience on it.
func IsPublicRoute(pattern string) bool { return pattern == publicResumeRoute }

// --- Repository ---

func (r *Repository) GetResumeShare(ctx context.Context, resumeID, ownerID string) (ResumeShare, bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return ResumeShare{}, false, nil
	}
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return ResumeShare{}, false, err
	}
	var out ResumeShare
	var slug *string
	err = r.db.Pool().QueryRow(ctx, `
select share_enabled, share_slug, share_views from linear_job.resumes
 where id = $1 and owner_profile_id = $2 and deleted_at is null`, rid, oid).Scan(&out.Enabled, &slug, &out.Views)
	if errors.Is(err, pgx.ErrNoRows) {
		return ResumeShare{}, false, nil
	}
	if err != nil {
		return ResumeShare{}, false, err
	}
	if slug != nil {
		out.Slug, out.Path = *slug, sharePath(*slug)
	}
	return out, true, nil
}

// SetResumeShare turns the link on or off; the first switch-on mints the slug,
// which then stays the same so a link once sent keeps working. Rotate swaps
// in newSlug (and resets the view count) so a leaked link stops working.
func (r *Repository) SetResumeShare(ctx context.Context, resumeID, ownerID string, enabled bool, newSlug string, rotate bool) (ResumeShare, bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return ResumeShare{}, false, nil
	}
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return ResumeShare{}, false, err
	}
	var out ResumeShare
	var slug *string
	err = r.db.Pool().QueryRow(ctx, `
update linear_job.resumes
   set share_enabled = $3,
       share_slug = case when $5 then $4 when $3 then coalesce(share_slug, $4) else share_slug end,
       share_views = case when $5 then 0 else share_views end
 where id = $1 and owner_profile_id = $2 and deleted_at is null
returning share_enabled, share_slug, share_views`, rid, oid, enabled, newSlug, rotate).Scan(&out.Enabled, &slug, &out.Views)
	if errors.Is(err, pgx.ErrNoRows) {
		return ResumeShare{}, false, nil
	}
	if err != nil {
		return ResumeShare{}, false, err
	}
	if slug != nil {
		out.Slug, out.Path = *slug, sharePath(*slug)
	}
	return out, true, nil
}

func (r *Repository) GetSharedResume(ctx context.Context, slug string) (*SharedResume, error) {
	var out SharedResume
	var mapping []byte
	err := r.db.Pool().QueryRow(ctx, `
select owner_profile_id::text, title, mapping, updated_at from linear_job.resumes
 where share_slug = $1 and share_enabled and deleted_at is null`, slug).Scan(&out.OwnerID, &out.Title, &mapping, &out.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out.Mapping = publicShareMapping(mapping)
	return &out, nil
}

// publicShareMapping is what a share link shows: the résumé as its typed
// mapping (keys a client stored beside it stay private) with the sections the
// owner hid left out, as every rendered copy leaves them out.
func publicShareMapping(raw []byte) json.RawMessage {
	var m Mapping
	if err := json.Unmarshal(raw, &m); err != nil {
		return json.RawMessage(`{}`)
	}
	hidden := func(section string) bool { return resumeSectionHidden(m.Presentation, section) }
	if hidden("summary") {
		m.Summary = ""
	}
	if hidden("skills") {
		m.Skills = []Skill{}
	}
	if hidden("experience") {
		m.Experience = []Experience{}
	}
	if hidden("projects") {
		m.Projects = []Project{}
	}
	if hidden("education") {
		m.Education = []Education{}
	}
	if hidden("certifications") {
		m.Certifications = []Certification{}
	}
	if hidden("awards") {
		m.Awards = nil
	}
	if hidden("publications") {
		m.Publications = nil
	}
	if hidden("languages") {
		m.Languages = nil
	}
	encoded, err := json.Marshal(m)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return encoded
}

func (r *Repository) CountResumeShareView(ctx context.Context, slug string) error {
	_, err := r.db.Pool().Exec(ctx, `
update linear_job.resumes set share_views = share_views + 1
 where share_slug = $1 and share_enabled and deleted_at is null`, slug)
	return err
}
