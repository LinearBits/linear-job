package jobhub

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

const (
	workspacePrefix    = "private/jobs-workspace/v1/"
	manifestLimit      = 16 << 20
	workspaceFileLimit = 96 << 20
)

var (
	workspaceID     = regexp.MustCompile(`^[0-9a-f]{32}$`)
	workspaceDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// A separately provisioned, read-only archive. No profile, extension, or
// résumé API can publish objects here or resolve keys from a supplied path.
type privateWorkspace struct {
	auth      jobcontract.HubAuthenticator
	email     string
	store     jobcontract.FileReader
	aead      cipher.AEAD
	drafts    cipher.AEAD
	followUps cipher.AEAD
	tracker   privateFollowUpStore
}

func newPrivateWorkspace(auth jobcontract.Authenticator, cfg jobcontract.PrivateWorkspace, tracker privateFollowUpStore) privateWorkspace {
	// The normal Jobs fallback for an authenticator without impersonation
	// support cannot prove this is the administrator's own session.
	session, ok := auth.(jobcontract.HubAuthenticator)
	email := strings.TrimSpace(cfg.Email)
	if !ok || email == "" || cfg.Store == nil {
		return privateWorkspace{}
	}
	key, err := base64.StdEncoding.Strict().DecodeString(strings.TrimSpace(cfg.Key))
	if err != nil || len(key) != 32 {
		return privateWorkspace{}
	}
	aead, err := workspaceCipher(key)
	if err != nil {
		return privateWorkspace{}
	}
	drafts, err := workspaceSubkey(key, "tracker-drafts")
	if err != nil {
		return privateWorkspace{}
	}
	followUps, err := workspaceSubkey(key, "follow-ups")
	if err != nil {
		return privateWorkspace{}
	}
	return privateWorkspace{
		auth: session, email: email, store: cfg.Store, aead: aead,
		drafts: drafts, followUps: followUps, tracker: tracker,
	}
}

func workspaceSubkey(key []byte, purpose string) (cipher.AEAD, error) {
	derived, err := hkdf.Key(sha256.New, key, nil, "linear-job/private-workspace/"+purpose+"/v1", 32)
	if err != nil {
		return nil, err
	}
	return workspaceCipher(derived)
}

func workspaceCipher(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

func (h *Hub) registerPrivateWorkspace(mux httproute.Router) {
	// The member preview guard also admits extension tokens. This surface
	// always checks the designated administrator's session, even in preview.
	routes := guardedRouter{mux: mux, guard: func(next http.HandlerFunc) http.HandlerFunc {
		released := h.releaseGuard(next)
		return func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "private, no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
			w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
			w.Header().Set("Referrer-Policy", "no-referrer")
			released(w, r)
		}
	}}
	routes.HandleFunc("GET /api/jobs/private-workspace/access", h.workspace.access)
	routes.HandleFunc("GET /api/jobs/private-workspace", h.workspace.content)
	routes.HandleFunc("GET /api/jobs/private-workspace/files/{id}", h.workspace.content)
	routes.HandleFunc("GET /api/jobs/private-workspace/follow-ups", h.workspace.privateTracker(false))
	routes.HandleFunc("POST /api/jobs/private-workspace/follow-ups", h.workspace.privateTracker(false))
	routes.HandleFunc("GET /api/jobs/private-workspace/reminders", h.workspace.privateTracker(true))
	routes.HandleFunc("POST /api/jobs/private-workspace/tracker/{id}/seal", h.workspace.draft(false))
	routes.HandleFunc("POST /api/jobs/private-workspace/tracker/{id}/open", h.workspace.draft(true))
}

func (ws *privateWorkspace) administrator(r *http.Request) string {
	if ws.auth == nil || ws.store == nil || ws.aead == nil || ws.drafts == nil ||
		len(r.Header.Values("Authorization")) != 0 || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		return ""
	}
	// The host applies the site origin allowlist. Exclude extension origins
	// even on a local server without an allowlist.
	for _, origin := range r.Header.Values("Origin") {
		if !strings.HasPrefix(origin, "https://") && !strings.HasPrefix(origin, "http://") {
			return ""
		}
	}
	ctx := r.Context()
	if ws.auth.IsImpersonating(ctx) {
		return ""
	}
	p, code, _ := ws.auth.ProfileFromRequest(ctx, r)
	if code != 0 || p == nil || strings.TrimSpace(p.ID) == "" ||
		p.IsAnonymous || p.IsSuspended() || !p.IsAdminTier() ||
		(p.AdminRole != "" && p.AdminRole != jobcontract.RoleOwner && p.AdminRole != jobcontract.RoleAdmin) ||
		p.EmailVerifiedAt == nil || p.EmailVerifiedAt.IsZero() ||
		!strings.EqualFold(strings.TrimSpace(p.Email), ws.email) {
		return ""
	}
	return p.ID
}

func (ws *privateWorkspace) access(w http.ResponseWriter, r *http.Request) {
	httputil.WriteJSON(w, http.StatusOK, map[string]bool{"available": ws.administrator(r) != ""})
}

type workspaceFile struct {
	ID     string `json:"id"`
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
	Role   string `json:"role,omitempty"`
}

// Verify the index on every download. Only a current entry can name a file,
// so a stale link cannot open a removed file even if the blob still exists.
// Other fields are for the UI and are returned verbatim after authentication.
func workspaceIndex(data []byte) (map[string]workspaceFile, bool) {
	var manifest struct {
		Version int             `json:"version"`
		Files   []workspaceFile `json:"files"`
	}
	if err := json.Unmarshal(data, &manifest); err != nil || manifest.Version != 1 || manifest.Files == nil {
		return nil, false
	}
	index := make(map[string]workspaceFile, len(manifest.Files))
	for _, f := range manifest.Files {
		if !workspaceID.MatchString(f.ID) || f.Path == "." || !fs.ValidPath(f.Path) ||
			f.Size < 0 || f.Size > workspaceFileLimit || !workspaceDigest.MatchString(f.SHA256) {
			return nil, false
		}
		if _, exists := index[f.ID]; exists {
			return nil, false
		}
		index[f.ID] = f
	}
	return index, true
}

func (ws *privateWorkspace) readIndex(ctx context.Context) ([]byte, map[string]workspaceFile, bool) {
	data, err := ws.decrypt(ctx, "manifest", manifestLimit)
	if err != nil {
		return nil, nil, false
	}
	index, ok := workspaceIndex(data)
	return data, index, ok
}

func (ws *privateWorkspace) content(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if ws.administrator(r) == "" || (id != "" && !workspaceID.MatchString(id)) {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	data, index, ok := ws.readIndex(r.Context())
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "private workspace unavailable")
		return
	}
	if id == "" {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write(data)
		return
	}
	file, found := index[id]
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	body, err := ws.decrypt(r.Context(), file.ID, file.Size)
	sum := sha256.Sum256(body)
	if err != nil || int64(len(body)) != file.Size || hex.EncodeToString(sum[:]) != file.SHA256 {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "private file unavailable")
		return
	}

	// Even HTML, email, and other active content only leave as attachments.
	name := strings.Map(func(c rune) rune {
		if unicode.IsControl(c) || c == '\\' {
			return '_'
		}
		return c
	}, path.Base(file.Path))
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	_, _ = w.Write(body)
}

// Objects use AES-256-GCM with a prefixed random 12-byte nonce. Bind each
// ciphertext to the exact storage key, so swapping two objects fails closed.
func (ws *privateWorkspace) decrypt(ctx context.Context, name string, limit int64) ([]byte, error) {
	key := workspacePrefix + name
	reader, err := ws.store.Download(ctx, key)
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	limit += int64(ws.aead.Overhead())
	var data []byte
	if name == "manifest" {
		data, err = io.ReadAll(io.LimitReader(reader, limit+1))
		if err != nil || int64(len(data)) > limit {
			return nil, errors.New("invalid workspace manifest")
		}
	} else {
		// Size comes from the authenticated index. Avoid allocating multiple
		// copies of a large document and detect both truncation and extra bytes.
		data = make([]byte, limit+1)
		n, err := io.ReadFull(reader, data)
		if err != io.ErrUnexpectedEOF || int64(n) != limit {
			return nil, errors.New("invalid workspace file size")
		}
		data = data[:n]
	}
	return ws.aead.Open(data[:0], nil, data, []byte(key))
}
