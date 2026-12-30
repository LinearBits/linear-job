package jobs

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/LinearBits/linear-bits/shared/clientip"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/internal/config"
)

// OAuth for the LinearBits MCP endpoint, hosted by the embedded Jobs connector.
// Public clients only: dynamic registration (RFC 7591) without a secret,
// authorization code with PKCE S256, and rotating refresh tokens. The consent
// page is the web app's /jobs/connect, which posts the candidate's approval to
// /api/mcp/oauth/authorize with their session.

const (
	scopeRead       = "jobs:read"
	scopeWrite      = "jobs:write"
	oauthCodeTTL    = 10 * time.Minute
	accessTokenTTL  = time.Hour
	refreshTokenTTL = 30 * 24 * time.Hour
	maxRedirectURIs = 5
	mcpTokenPrefix  = "lbj_"
)

var (
	pkceRe         = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
	customSchemeRe = regexp.MustCompile(`^[a-z][a-z0-9+.-]*\.[a-z0-9+.-]+$`)
)

// allowedDesktopRedirectSchemes enumerates known desktop MCP IDE schemes permitted
// alongside RFC 8252 reverse-domain private-use schemes.
var allowedDesktopRedirectSchemes = map[string]struct{}{
	"cursor": {}, "vscode": {}, "vscode-insiders": {}, "windsurf": {}, "zed": {},
	"claude": {}, "raycast": {}, "warp": {}, "kiro": {}, "trae": {},
	"antigravity": {}, "cline": {}, "void": {}, "codium": {}, "positron": {},
}

// OAuthClient is a registered connector.
type OAuthClient struct {
	ClientID        string   `json:"client_id"`
	ClientName      string   `json:"client_name"`
	RedirectURIs    []string `json:"redirect_uris"`
	ScopesSupported []string `json:"scopes_supported,omitempty"`
}

// ConnectedApp is one client holding live tokens for the candidate.
type ConnectedApp struct {
	ClientID    string     `json:"clientId"`
	ClientName  string     `json:"clientName"`
	Scopes      []string   `json:"scopes"`
	ConnectedAt time.Time  `json:"connectedAt"`
	LastUsedAt  *time.Time `json:"lastUsedAt,omitempty"`
}

// tokenGrant is what a valid access token stands for.
// Connector routes are called by an assistant's server or by Telegram, never
// with a Jobs session: discovery, client registration, token exchange, the
// MCP endpoint (bearer token, judged per call by connectorAllowed) and the
// signed Telegram webhook.
const (
	routeProtectedResource    = "GET /.well-known/oauth-protected-resource"
	routeProtectedResourceMCP = "GET /.well-known/oauth-protected-resource/api/mcp"
	routeAuthorizationServer  = "GET /.well-known/oauth-authorization-server"
	routeOAuthRegister        = "POST /api/oauth/register"
	routeOAuthToken           = "POST /api/oauth/token" //nolint:gosec // route path constant, not a credential
	routeOAuthRevoke          = "POST /api/oauth/revoke"
	routeMCP                  = "POST /api/mcp"
	routeTelegramWebhook      = "POST /api/telegram/webhook"
)

// IsConnectorRoute reports whether pattern is one of the connector routes, so
// the hub applies only its release check there.
func IsConnectorRoute(pattern string) bool {
	switch pattern {
	case routeProtectedResource, routeProtectedResourceMCP, routeAuthorizationServer,
		routeOAuthRegister, routeOAuthToken, routeOAuthRevoke, routeMCP, "/api/mcp", routeTelegramWebhook:
		return true
	}
	return false
}

type tokenGrant struct {
	TokenID   string
	ProfileID string
	ClientID  string
	Scopes    []string
}

type issuedTokens struct {
	AccessToken  string `json:"access_token"`
	TokenType    string `json:"token_type"`
	ExpiresIn    int    `json:"expires_in"`
	RefreshToken string `json:"refresh_token"`
	Scope        string `json:"scope"`
}

// oauthStore is optional so handler fakes need not implement it.
type oauthStore interface {
	CreateOAuthClient(ctx context.Context, c OAuthClient) error
	GetOAuthClient(ctx context.Context, clientID string) (*OAuthClient, error)
	CreateOAuthCode(ctx context.Context, codeHash, clientID, profileID, redirectURI, challenge, scope string, expires time.Time) error
	TakeOAuthCode(ctx context.Context, codeHash string) (clientID, profileID, redirectURI, challenge, scope string, found bool, err error)
	IssueOAuthTokens(ctx context.Context, clientID, profileID, scope, accessHash, refreshHash string, accessExp, refreshExp time.Time) error
	RotateRefreshToken(ctx context.Context, refreshHash, clientID, accessHash, newRefreshHash string, accessExp, refreshExp time.Time) (scope string, ok bool, reused bool, err error)
	LookupAccessToken(ctx context.Context, accessHash string) (*tokenGrant, error)
	ListConnectedApps(ctx context.Context, profileID string) ([]ConnectedApp, error)
	RevokeConnectedApp(ctx context.Context, profileID, clientID string) (bool, error)
	RevokeByRefresh(ctx context.Context, refreshHash, clientID string) error
}

func (h *Handler) oauth() (oauthStore, bool) {
	store := h.storesView().oauthStore
	ok := store != nil
	return store, ok
}

func hashSecret(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}

func randomToken(prefix string) (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return prefix + base64.RawURLEncoding.EncodeToString(buf), nil
}

// apiBaseURL is where this API is reached from outside.
func apiBaseURL(r *http.Request) string {
	if v := config.APIPublicURL(); v != "" {
		return v
	}
	scheme := "https"
	if r.TLS == nil && (strings.HasPrefix(r.Host, "localhost") || strings.HasPrefix(r.Host, "127.0.0.1")) {
		scheme = "http"
	}
	if config.TrustProxyHeaders() {
		if fwd := r.Header.Get("X-Forwarded-Proto"); fwd == "http" || fwd == "https" {
			scheme = fwd
		}
	}
	return scheme + "://" + r.Host
}

// appBaseURL is where the web app (and its consent page) lives.
func appBaseURL(r *http.Request) string {
	if v := config.AppURL(); v != "" {
		return v
	}
	return apiBaseURL(r)
}

func (h *Handler) handleProtectedResourceMetadata(w http.ResponseWriter, r *http.Request) {
	base := apiBaseURL(r)
	w.Header().Set("Access-Control-Allow-Origin", "*")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"resource":                 base + "/api/mcp",
		"authorization_servers":    []string{base},
		"scopes_supported":         h.mcpScopes(r.Context(), nil),
		"bearer_methods_supported": []string{"header"},
		"resource_name":            "LinearBits",
	})
}

func (h *Handler) handleAuthorizationServerMetadata(w http.ResponseWriter, r *http.Request) {
	base := apiBaseURL(r)
	w.Header().Set("Access-Control-Allow-Origin", "*")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"issuer":                                base,
		"authorization_endpoint":                appBaseURL(r) + "/jobs/connect",
		"token_endpoint":                        base + "/api/oauth/token",
		"registration_endpoint":                 base + "/api/oauth/register",
		"revocation_endpoint":                   base + "/api/oauth/revoke",
		"response_types_supported":              []string{"code"},
		"grant_types_supported":                 []string{"authorization_code", "refresh_token"},
		"code_challenge_methods_supported":      []string{"S256"},
		"token_endpoint_auth_methods_supported": []string{"none"},
		"scopes_supported":                      h.mcpScopes(r.Context(), nil),
	})
}

// registrationLimit keeps anonymous registration from filling the table.
var registrationLimit = newWindowLimiter(oauthLimitKeyCap)

func allowRegistration(key string, now time.Time) bool {
	return registrationLimit.allow(key, 20, time.Hour, now)
}

// validRedirectURI accepts https, loopback http (any port) and reverse-domain
// private-use schemes (RFC 8252); never a fragment.
func validRedirectURI(raw string) bool {
	if len(raw) > 500 {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || strings.Contains(raw, "#") || u.Scheme == "" || u.User != nil || strings.Contains(raw, "\\") {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	switch scheme {
	case "https":
		return u.Host != ""
	case "http":
		host := u.Hostname()
		return host == "localhost" || host == "127.0.0.1" || host == "::1"
	}
	if _, allowed := allowedDesktopRedirectSchemes[scheme]; allowed {
		return true
	}
	return len(scheme) <= 64 && customSchemeRe.MatchString(scheme)
}

func oauthError(w http.ResponseWriter, status int, code, description string) {
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, status, map[string]string{"error": code, "error_description": description})
}

func (h *Handler) handleOAuthRegister(w http.ResponseWriter, r *http.Request) {
	store, ok := h.oauth()
	if !ok {
		oauthError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "connected apps are not available")
		return
	}
	if !allowRegistration(clientip.LimitKey(r), time.Now()) {
		oauthError(w, http.StatusTooManyRequests, "invalid_request", "too many registrations; try later")
		return
	}
	var body struct {
		ClientName   string   `json:"client_name"`
		RedirectURIs []string `json:"redirect_uris"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil {
		oauthError(w, http.StatusBadRequest, "invalid_client_metadata", "body must be JSON")
		return
	}
	// Control characters (NUL above all, which Postgres text refuses) never
	// belong in the name the consent screen shows.
	name := strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, body.ClientName))
	if name == "" {
		name = "AI assistant"
	}
	name = clampLen(name, 100)
	if len(body.RedirectURIs) == 0 || len(body.RedirectURIs) > maxRedirectURIs {
		oauthError(w, http.StatusBadRequest, "invalid_redirect_uri", "register 1 to 5 redirect URIs")
		return
	}
	for _, uri := range body.RedirectURIs {
		if !validRedirectURI(uri) {
			oauthError(w, http.StatusBadRequest, "invalid_redirect_uri", "redirect URIs must be https, loopback http, or a private-use scheme")
			return
		}
	}
	clientID, err := randomToken("lbc_")
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "registration failed")
		return
	}
	client := OAuthClient{ClientID: clientID, ClientName: name, RedirectURIs: body.RedirectURIs}
	if err := store.CreateOAuthClient(r.Context(), client); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "registration failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{
		"client_id":                  client.ClientID,
		"client_name":                client.ClientName,
		"redirect_uris":              client.RedirectURIs,
		"token_endpoint_auth_method": "none",
		"grant_types":                []string{"authorization_code", "refresh_token"},
		"response_types":             []string{"code"},
		"client_id_issued_at":        time.Now().Unix(),
	})
}

// handleOAuthClientInfo is what the consent page shows about a client.
func (h *Handler) handleOAuthClientInfo(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.oauth()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "connected apps are not available")
		return
	}
	client, err := store.GetOAuthClient(r.Context(), r.PathValue("id"))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if client == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "unknown app")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	info := *client
	info.ScopesSupported = h.mcpScopes(r.Context(), p)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"client": info})
}

// Never broaden an earlier grant. New host scopes require explicit consent,
// even if tools are added or flags change while the token is alive.
func (h *Handler) mcpScopes(ctx context.Context, p *jobcontract.Profile) []string {
	scopes := []string{scopeRead, scopeWrite}
	if h.mcpProvider != nil {
		for _, tool := range h.mcpProvider(ctx, p) {
			if tool.Scope != "" && !slices.Contains(scopes, tool.Scope) {
				scopes = append(scopes, tool.Scope)
			}
		}
	}
	return scopes
}

func normalizeScopes(raw string, supported []string) (string, bool) {
	if strings.TrimSpace(raw) == "" {
		return scopeRead, true
	}
	var out []string
	for _, s := range strings.Fields(raw) {
		if !slices.Contains(supported, s) {
			return "", false
		}
		if !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	if slices.Contains(out, scopeWrite) && !slices.Contains(out, scopeRead) {
		out = append([]string{scopeRead}, out...)
	}
	return strings.Join(out, " "), true
}

// handleOAuthAuthorize records the signed-in candidate's approval and returns
// where to send the browser: the client's redirect URI with a one-time code.
func (h *Handler) handleOAuthAuthorize(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if state, ok := h.auth.(impersonationState); ok && state.IsImpersonating(ctx) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "connect apps from your own account, not while impersonating")
		return
	}
	store, ok := h.oauth()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "connected apps are not available")
		return
	}
	var body struct {
		ClientID            string `json:"clientId"`
		RedirectURI         string `json:"redirectUri"`
		CodeChallenge       string `json:"codeChallenge"`
		CodeChallengeMethod string `json:"codeChallengeMethod"`
		Scope               string `json:"scope"`
		Resource            string `json:"resource"`
		State               string `json:"state"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	client, err := store.GetOAuthClient(ctx, body.ClientID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if client == nil || !matchesRegisteredRedirectURI(client.RedirectURIs, body.RedirectURI) {
		// Never redirect to an unregistered address.
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown app or redirect address")
		return
	}
	if body.CodeChallengeMethod != "S256" || !pkceRe.MatchString(body.CodeChallenge) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "the app must use PKCE with S256")
		return
	}
	if body.Resource != "" && strings.TrimRight(strings.TrimSpace(body.Resource), "/") != apiBaseURL(r)+"/api/mcp" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown resource")
		return
	}
	scope, valid := normalizeScopes(body.Scope, h.mcpScopes(ctx, p))
	if !valid {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown scope")
		return
	}
	code, err := randomToken("lbo_")
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not approve")
		return
	}
	if err := store.CreateOAuthCode(ctx, hashSecret(code), client.ClientID, p.ID, body.RedirectURI, body.CodeChallenge, scope,
		time.Now().Add(oauthCodeTTL)); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not approve")
		return
	}
	target, _ := url.Parse(body.RedirectURI)
	q := target.Query()
	q.Set("code", code)
	if body.State != "" {
		q.Set("state", body.State)
	}
	q.Set("iss", apiBaseURL(r))
	target.RawQuery = q.Encode()
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"redirect": target.String()})
}

func containsExact(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}

func pkceMatches(verifier, challenge string) bool {
	if !pkceRe.MatchString(verifier) {
		return false
	}
	sum := sha256.Sum256([]byte(verifier))
	got := base64.RawURLEncoding.EncodeToString(sum[:])
	return subtle.ConstantTimeCompare([]byte(got), []byte(challenge)) == 1
}

func (h *Handler) issueTokens(ctx context.Context, store oauthStore, clientID, profileID, scope string) (issuedTokens, error) {
	access, err := randomToken(mcpTokenPrefix)
	if err != nil {
		return issuedTokens{}, err
	}
	refresh, err := randomToken("lbr_")
	if err != nil {
		return issuedTokens{}, err
	}
	now := time.Now()
	if err := store.IssueOAuthTokens(ctx, clientID, profileID, scope, hashSecret(access), hashSecret(refresh),
		now.Add(accessTokenTTL), now.Add(refreshTokenTTL)); err != nil {
		return issuedTokens{}, err
	}
	return issuedTokens{AccessToken: access, TokenType: "Bearer", ExpiresIn: int(accessTokenTTL.Seconds()), RefreshToken: refresh, Scope: scope}, nil
}

// handleOAuthToken trades a code (with its PKCE verifier) or a refresh token
// for a new access token. Form-encoded, per RFC 6749.
func (h *Handler) handleOAuthToken(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if !allowOAuthEndpoint("token_ip", clientip.LimitKey(r), 240, time.Minute, time.Now()) {
		oauthError(w, http.StatusTooManyRequests, "invalid_request", "too many token requests; try later")
		return
	}
	store, ok := h.oauth()
	if !ok {
		oauthError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "connected apps are not available")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	if err := r.ParseForm(); err != nil {
		oauthError(w, http.StatusBadRequest, "invalid_request", "send a form-encoded body")
		return
	}
	// All issued tokens have a single audience. Older clients can omit the
	// indicator, but an explicit target must identify this exact server.
	if targets := r.PostForm["resource"]; len(targets) != 0 && (len(targets) != 1 || strings.TrimRight(strings.TrimSpace(targets[0]), "/") != apiBaseURL(r)+"/api/mcp") {
		oauthError(w, http.StatusBadRequest, "invalid_target", "use the advertised MCP resource")
		return
	}
	clientID := r.PostForm.Get("client_id")
	if !allowOAuthEndpoint("token", oauthClientRateLimitKey(r, clientID), 60, time.Minute, time.Now()) {
		oauthError(w, http.StatusTooManyRequests, "invalid_request", "too many token requests for this client; try later")
		return
	}
	switch r.PostForm.Get("grant_type") {
	case "authorization_code":
		gotClient, profileID, redirectURI, challenge, scope, found, err := store.TakeOAuthCode(ctx, hashSecret(r.PostForm.Get("code")))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token failed")
			return
		}
		if !found || gotClient != clientID || redirectURI != r.PostForm.Get("redirect_uri") ||
			!pkceMatches(r.PostForm.Get("code_verifier"), challenge) {
			oauthError(w, http.StatusBadRequest, "invalid_grant", "the authorization code is unknown, used, expired, or does not match redirect_uri/code_verifier; restart authorization in your assistant")
			return
		}
		tokens, err := h.issueTokens(ctx, store, clientID, profileID, scope)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token failed")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		httputil.WriteJSON(w, http.StatusOK, tokens)
	case "refresh_token":
		access, err := randomToken(mcpTokenPrefix)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token failed")
			return
		}
		refresh, err := randomToken("lbr_")
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token failed")
			return
		}
		now := time.Now()
		scope, rotated, _, err := store.RotateRefreshToken(ctx, hashSecret(r.PostForm.Get("refresh_token")), clientID,
			hashSecret(access), hashSecret(refresh), now.Add(accessTokenTTL), now.Add(refreshTokenTTL))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "token failed")
			return
		}
		if !rotated {
			oauthError(w, http.StatusBadRequest, "invalid_grant", "the refresh token is unknown, used, expired, or revoked; reconnect LinearBits in your assistant settings")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		httputil.WriteJSON(w, http.StatusOK, issuedTokens{AccessToken: access, TokenType: "Bearer",
			ExpiresIn: int(accessTokenTTL.Seconds()), RefreshToken: refresh, Scope: scope})
	default:
		oauthError(w, http.StatusBadRequest, "unsupported_grant_type", "use authorization_code or refresh_token")
	}
}

// handleOAuthRevoke revokes the app behind an access or refresh token. An
// unknown token answers 200, per RFC 7009; a failed revocation answers 503 so
// the client keeps the token and retries.
func (h *Handler) handleOAuthRevoke(w http.ResponseWriter, r *http.Request) {
	if !allowOAuthEndpoint("revoke_ip", clientip.LimitKey(r), 240, time.Minute, time.Now()) {
		oauthError(w, http.StatusTooManyRequests, "invalid_request", "too many revocation requests; try later")
		return
	}
	store, ok := h.oauth()
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	if ok && r.ParseForm() == nil {
		clientID := strings.TrimSpace(r.PostForm.Get("client_id"))
		if !allowOAuthEndpoint("revoke", oauthClientRateLimitKey(r, clientID), 60, time.Minute, time.Now()) {
			oauthError(w, http.StatusTooManyRequests, "invalid_request", "too many revocation requests; try later")
			return
		}
		token := strings.TrimSpace(r.PostForm.Get("token"))
		if token == "" {
			w.WriteHeader(http.StatusOK)
			return
		}
		if err := revokeOAuthToken(r.Context(), store, token, clientID); err != nil {
			slog.ErrorContext(r.Context(), "jobs: OAuth revocation failed", "error", err)
			oauthError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "the token was not revoked; try again")
			return
		}
	}
	w.WriteHeader(http.StatusOK)
}

func revokeOAuthToken(ctx context.Context, store oauthStore, token, clientID string) error {
	grant, err := store.LookupAccessToken(ctx, hashSecret(token))
	if err != nil {
		return err
	}
	if grant == nil {
		return store.RevokeByRefresh(ctx, hashSecret(token), clientID)
	}
	if clientID != "" && grant.ClientID != clientID {
		return nil
	}
	_, err = store.RevokeConnectedApp(ctx, grant.ProfileID, grant.ClientID)
	return err
}

// bearerGrant resolves the request's access token, or writes 401 with the
// pointer MCP clients use to discover the authorization server.
