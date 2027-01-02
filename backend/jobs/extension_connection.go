package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/config"
)

const (
	// DefaultMinExtensionVersion is the oldest Job Companion the AI Apply
	// runner routes accept unless JOBS_MIN_EXTENSION_VERSION says otherwise.
	DefaultMinExtensionVersion = "0.9.0"

	headerCompanionVersion = "X-Companion-Version"
	headerCompanionBuild   = "X-Companion-Build"

	extensionRotateLead     = 30 * 24 * time.Hour
	extensionRotationMinAge = 24 * time.Hour
	extensionRotationGrace  = 10 * time.Minute
	maxLiveExtensionTokens  = 10
)

// extensionCapabilities tells the extension which server features it can use.
var extensionCapabilities = []string{
	"scopes", "conflicts", "pairing-codes", "live-sync", "token-rotation", "review-before-submit", "connection-info",
	"portal-credentials", "inbox-threads", "feature-access", "excluded-companies",
}

var extensionClientBuilds = []string{"store", "dev", "workspace", "worker"}

var extensionVersionPattern = regexp.MustCompile(`^[0-9]{1,6}(\.[0-9]{1,6}){0,3}([-+][0-9A-Za-z.+-]{0,20})?$`)

// extensionRuntime is the connection and live-sync wiring the hub supplies.
type extensionRuntime struct {
	events ApplicationEventBus
	// minVersion is enforced on the AI Apply runner routes when set.
	minVersion      string
	mailer          extensionMailer
	streamHeartbeat time.Duration
	streamLifetime  time.Duration
	pairingLimiter  *pairingRedeemLimiter
}

type extensionMailer interface {
	Available() bool
	AppBaseURL() string
	SendNotification(ctx context.Context, to string, data mail.NotificationData) error
}

// SetApplicationEventBus wires the application.changed fan-out.
func (h *Handler) SetApplicationEventBus(bus ApplicationEventBus) {
	if h != nil {
		h.ext.events = bus
	}
}

// RequireExtensionVersion makes the AI Apply runner routes refuse a Job
// Companion older than minVersion (or one that does not say its version).
func (h *Handler) RequireExtensionVersion(minVersion string) {
	if h != nil && validExtensionVersion(minVersion) {
		h.ext.minVersion = minVersion
	}
}

// MinExtensionVersionFromEnv reads JOBS_MIN_EXTENSION_VERSION, falling back to
// DefaultMinExtensionVersion.
func MinExtensionVersionFromEnv() string {
	if v := config.MinExtensionVersion(); validExtensionVersion(v) {
		return v
	}
	return DefaultMinExtensionVersion
}

func (h *Handler) minExtensionVersion() string {
	if h.ext.minVersion != "" {
		return h.ext.minVersion
	}
	return DefaultMinExtensionVersion
}

// extensionClient is what the extension says about itself on every request.
type extensionClient struct {
	Version string
	Build   string
}

func extensionClientOf(r *http.Request) extensionClient {
	var client extensionClient
	if v := strings.TrimSpace(r.Header.Get(headerCompanionVersion)); validExtensionVersion(v) {
		client.Version = v
	}
	if b := strings.ToLower(strings.TrimSpace(r.Header.Get(headerCompanionBuild))); slices.Contains(extensionClientBuilds, b) {
		client.Build = b
	}
	return client
}

func validExtensionVersion(v string) bool {
	return len(v) <= 32 && extensionVersionPattern.MatchString(v)
}

// compareExtensionVersions orders dotted versions numerically; a pre-release
// or build suffix is ignored, and missing parts count as zero.
func compareExtensionVersions(a, b string) int {
	pa, pb := extensionVersionParts(a), extensionVersionParts(b)
	for i := range 4 {
		if pa[i] != pb[i] {
			if pa[i] < pb[i] {
				return -1
			}
			return 1
		}
	}
	return 0
}

func extensionVersionParts(v string) [4]int {
	var out [4]int
	if i := strings.IndexAny(v, "-+"); i >= 0 {
		v = v[:i]
	}
	for i, part := range strings.SplitN(v, ".", 4) {
		n, err := strconv.Atoi(part)
		if err != nil {
			break
		}
		out[i] = n
	}
	return out
}

// extensionConnection is the token behind an extension request.
type extensionConnection struct {
	ID        string
	ProfileID string
	Name      string
	// Scopes are the stored scopes until requireExtensionConnection replaces
	// them with the effective set.
	Scopes    []string
	CreatedAt time.Time
	ExpiresAt time.Time
	// Rotated is a token replaced by rotation, valid only for its grace period.
	Rotated bool
}

type extensionTokenState int

const (
	extensionTokenActive extensionTokenState = iota
	extensionTokenUnknown
	extensionTokenExpired
	extensionTokenRevoked
)

// extensionTokenInspector resolves a token to its connection, or says why it
// no longer works, and records the client that used it. The repository
// implements it; handler fakes may offer only AuthenticateExtensionToken.
type extensionTokenInspector interface {
	InspectExtensionToken(ctx context.Context, tokenHash string, client extensionClient) (extensionConnection, extensionTokenState, error)
}

func writeConnectionError(w http.ResponseWriter, code, message string) {
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteProblem(w, nil, httputil.NewProblem(nil, http.StatusUnauthorized, code, message))
}

// authenticateExtensionConnection resolves the request's bearer token without
// checking route scopes. A 401 names why: connection_required,
// connection_expired or connection_revoked.
func (h *Handler) authenticateExtensionConnection(w http.ResponseWriter, r *http.Request) (extensionConnection, bool) {
	store, ok := h.extensionStore(w, r)
	if !ok {
		return extensionConnection{}, false
	}
	token, present := extensionBearerToken(r)
	if !present {
		writeConnectionError(w, "connection_required", "extension connection required")
		return extensionConnection{}, false
	}
	hash := extensionTokenHash(token)
	var conn extensionConnection
	state := extensionTokenRevoked
	var err error
	if inspector, ok := store.(extensionTokenInspector); ok {
		conn, state, err = inspector.InspectExtensionToken(r.Context(), hash, extensionClientOf(r))
	} else {
		var authenticated bool
		conn.ProfileID, conn.Scopes, authenticated, err = store.AuthenticateExtensionToken(r.Context(), hash)
		if authenticated {
			state = extensionTokenActive
		}
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "authentication failed")
		return extensionConnection{}, false
	}
	switch state {
	case extensionTokenActive:
		w.Header().Set("Cache-Control", "no-store")
		return conn, true
	case extensionTokenExpired:
		writeConnectionError(w, "connection_expired", "extension connection expired")
	default:
		writeConnectionError(w, "connection_revoked", "extension connection revoked")
	}
	return extensionConnection{}, false
}

// requireExtensionConnection authenticates the token, checks it holds the
// scope the matched route requires (extensionRouteScope), and refuses an
// outdated runner on the AI Apply routes. conn.Scopes are the effective scopes.
func (h *Handler) requireExtensionConnection(w http.ResponseWriter, r *http.Request) (extensionConnection, bool) {
	conn, ok := h.authenticateExtensionConnection(w, r)
	if !ok {
		return extensionConnection{}, false
	}
	conn.Scopes = effectiveExtensionScopes(conn.Scopes)
	required, known := extensionRouteScope(r.Pattern)
	if !known || !slices.Contains(conn.Scopes, required) {
		writeInsufficientScope(w, required)
		return extensionConnection{}, false
	}
	if h.refuseOutdatedRunner(w, r) {
		return extensionConnection{}, false
	}
	return conn, true
}

// refuseOutdatedRunner answers 426 on an AI Apply runner route when the
// extension is older than the minimum or does not say its version.
func (h *Handler) refuseOutdatedRunner(w http.ResponseWriter, r *http.Request) bool {
	if h.ext.minVersion == "" || !strings.HasPrefix(r.URL.Path, extensionAIApplyRoutePrefix) {
		return false
	}
	client := extensionClientOf(r)
	if client.Version != "" && compareExtensionVersions(client.Version, h.ext.minVersion) >= 0 {
		return false
	}
	httputil.WriteJSON(w, http.StatusUpgradeRequired, map[string]string{
		"error":               "Update Job Companion to keep using AI Apply.",
		"code":                "upgrade_required",
		"minExtensionVersion": h.ext.minVersion,
	})
	return true
}

// accountFingerprint names the account a Companion is paired with without
// revealing its id: the first 32 hex characters of
// SHA-256("linear-jobs-account:" + profileID).
func accountFingerprint(profileID string) string {
	sum := sha256.Sum256([]byte("linear-jobs-account:" + profileID))
	return hex.EncodeToString(sum[:])[:32]
}

// addExtensionBootstrapConnection adds the version, capability, account and
// connection details bootstrap reports.
func (h *Handler) addExtensionBootstrapConnection(ctx context.Context, conn extensionConnection, resp map[string]any) {
	resp["minExtensionVersion"] = h.minExtensionVersion()
	resp["capabilities"] = slices.Clone(extensionCapabilities)
	resp["accountFingerprint"] = accountFingerprint(conn.ProfileID)
	if p, err := h.profileByID(ctx, conn.ProfileID); err == nil && p != nil {
		if email := strings.TrimSpace(p.Email); email != "" {
			resp["accountEmail"] = email
		}
		// The companion shows what the plan includes and never decides it.
		resp["features"] = h.featureAccess(ctx, p)
	}
	if conn.ID == "" {
		return
	}
	resp["connection"] = map[string]any{
		"id":          conn.ID,
		"name":        conn.Name,
		"createdAt":   conn.CreatedAt,
		"expiresAt":   conn.ExpiresAt,
		"rotateAfter": conn.ExpiresAt.Add(-extensionRotateLead),
	}
}
