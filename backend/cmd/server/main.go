// Command server runs Linear Jobs as a standalone HTTP service backed by its
// own Postgres database and serviceauth-authenticated Core Platform HTTP ports.
package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"runtime/debug"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/LinearBits/linear-bits/shared/clientip"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	"github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/logging"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/ratelimit"
	"github.com/LinearBits/linear-bits/shared/safe"
	"github.com/LinearBits/linear-bits/shared/serviceauth"
	"github.com/jackc/pgx/v5/pgxpool"

	jobhub "github.com/LinearBits/linear-job"
	"github.com/LinearBits/linear-job/internal/config"
)

const (
	defaultReadHeaderTimeout = 10 * time.Second
	defaultReadTimeout       = 30 * time.Second
	defaultIdleTimeout       = 120 * time.Second
	defaultShutdownTimeout   = 20 * time.Second
	globalRateBurst          = 120
	globalRateWindow         = time.Minute
)

func main() {
	if err := run(); err != nil {
		slog.Error("jobs server exited with error", logging.ErrorAttr(err))
		os.Exit(1)
	}
}

func run() error {
	cfg := config.LoadStandalone()
	logger := newLogger(cfg.LogFormat, cfg.LogLevel)
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(logging.WithScope(context.Background(), logging.ScopeJobs), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if cfg.DatabaseURL == "" {
		return errors.New("DATABASE_URL is required")
	}
	if cfg.CoreAPIURL == "" || cfg.InternalServiceJWTSecret == "" {
		return errors.New("CORE_API_URL (or CORE_PLATFORM_URL) and INTERNAL_SERVICE_JWT_SECRET are required")
	}
	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	if poolCfg.ConnConfig.RuntimeParams == nil {
		poolCfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	poolCfg.ConnConfig.RuntimeParams["search_path"] = "jobs,public"

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		return fmt.Errorf("connect jobs database: %w", err)
	}
	defer pool.Close()

	pingCtx, cancelPing := context.WithTimeout(ctx, 5*time.Second)
	if err := pool.Ping(pingCtx); err != nil {
		cancelPing()
		return fmt.Errorf("ping jobs database: %w", err)
	}
	cancelPing()

	signer, signErr := serviceauth.NewSigner(cfg.InternalServiceJWTSecret, cfg.ServiceAuthIssuer, 0)
	if signErr != nil {
		return fmt.Errorf("configure serviceauth signer: %w", signErr)
	}
	client, clientErr := httpport.NewClient(httpport.Config{
		BaseURL:  cfg.CoreAPIURL,
		Signer:   signer,
		Audience: cfg.ServiceAuthAudience,
	})
	if clientErr != nil {
		return fmt.Errorf("configure core httpport client: %w", clientErr)
	}
	ports := newCorePorts(client)
	deps := jobcontract.Deps{
		Pool:              pool,
		Auth:              ports,
		Profiles:          ports,
		ProfileLookupPort: client,
		UserFileStorePort: client,
		LearningEvidence:  client,
		TechSkills:        client,
		Entitlements:      ports,
	}
	if cfg.OpenAIAPIKey != "" {
		// NewServerClientWithModel delegates to NewClientWithKey, which reads
		// OPENAI_BASE_URL via shared/config.LoadOpenAI().
		deps.AI = llm.NewServerClientWithModel(cfg.OpenAIAPIKey, cfg.OpenAIModel)
	}
	deps.Mail = initStandaloneMail()
	standaloneRuntime := configureStandaloneDeps(&deps, cfg, client, signer)

	hub := jobhub.New(deps, jobcontract.Config{HostManagedMCP: standaloneRuntime.hostManagedMCP()})
	wireStandaloneHub(hub, standaloneRuntime)
	handler := buildHTTPHandlerWithOptions(hub, pool, cfg.TrustProxyHeaders, cfg.AllowedOrigins)
	handler = wrapStandaloneInternalRoutes(handler, hub, pool, standaloneRuntime)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ReadHeaderTimeout: defaultReadHeaderTimeout,
		ReadTimeout:       defaultReadTimeout,
		MaxHeaderBytes:    1 << 20,
		// WriteTimeout is intentionally omitted so SSE streams
		// (/api/jobs/notifications/stream, /api/employer/notifications/stream)
		// are not killed every 60s.
		IdleTimeout: defaultIdleTimeout,
	}

	workerCtx, cancelWorkers := context.WithCancel(ctx)
	var workerWG sync.WaitGroup
	for _, w := range hub.Workers() {
		worker := w
		safe.GoWG(workerCtx, &workerWG, "jobs.worker."+worker.Name, func(c context.Context) {
			worker.Run(c)
		})
	}

	errCh := make(chan error, 1)
	safe.GoFunc("jobs.http_server", func() {
		slog.InfoContext(ctx, "jobs standalone server listening", "addr", srv.Addr)
		if serveErr := srv.ListenAndServe(); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			errCh <- serveErr
		}
		close(errCh)
	})

	var runErr error
	select {
	case serveErr := <-errCh:
		if serveErr != nil {
			runErr = fmt.Errorf("jobs server failed: %w", serveErr)
		}
	case <-ctx.Done():
		slog.InfoContext(ctx, "jobs server shutting down")
	}

	cancelWorkers()
	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), defaultShutdownTimeout)
	defer cancelShutdown()
	workersDone := make(chan struct{})
	safe.GoFunc("jobs.workers_wait", func() {
		workerWG.Wait()
		close(workersDone)
	})
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.WarnContext(shutdownCtx, "http shutdown error", logging.ErrorAttr(err))
		_ = srv.Close()
	}
	select {
	case <-workersDone:
	case <-shutdownCtx.Done():
		slog.WarnContext(shutdownCtx, "jobs workers did not stop before shutdown timeout")
	}
	return runErr
}

func buildHTTPHandler(hub *jobhub.Hub, pool *pgxpool.Pool) http.Handler {
	return buildHTTPHandlerWithOptions(hub, pool, false, nil)
}

func buildHTTPHandlerWithOptions(hub *jobhub.Hub, pool *pgxpool.Pool, trustProxyHeaders bool, allowedOrigins []string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		httputil.WriteJSON(w, http.StatusOK, map[string]string{
			"status": "ok",
			"scope":  logging.ScopeJobs,
		})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if pool == nil {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "not_ready", "database unavailable")
			return
		}
		pingCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := pool.Ping(pingCtx); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "database not ready")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]string{
			"status": "ready",
			"scope":  logging.ScopeJobs,
		})
	})
	if hub != nil {
		hub.Register(mux)
	}
	if spa := httputil.NewSPAHandler(strings.TrimSpace(os.Getenv("SPA_DIST_DIR"))); spa != nil {
		mux.Handle("/", spa)
	}
	limiter := ratelimit.NewKeyed(globalRateBurst, globalRateWindow)
	ipResolver := clientip.ResolverFromEnv()
	return logging.RequestIDMiddleware(trustProxyHeaders)(
		securityHeadersMiddleware(trustProxyHeaders,
			originGuardMiddleware(allowedOrigins,
				scopeMiddleware(
					impersonationMiddleware(
						recoverMiddleware(
							rateLimitMiddleware(limiter, ipResolver, mux),
						),
					),
				),
			),
		),
	)
}

func securityHeadersMiddleware(trustForwardedProto bool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS != nil || (trustForwardedProto && strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https")) {
			w.Header().Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload")
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		next.ServeHTTP(w, r)
	})
}

func originGuardMiddleware(allowedOrigins []string, next http.Handler) http.Handler {
	if len(allowedOrigins) == 0 {
		return next
	}
	allowed := make(map[string]struct{}, len(allowedOrigins))
	for _, o := range allowedOrigins {
		allowed[strings.TrimRight(strings.ToLower(strings.TrimSpace(o)), "/")] = struct{}{}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" {
			next.ServeHTTP(w, r)
			return
		}
		origins := r.Header.Values("Origin")
		if len(origins) > 1 {
			w.Header().Add("Vary", "Origin")
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "origin_not_allowed", "origin not allowed")
			return
		}
		trimmedOrigin := ""
		if len(origins) == 1 {
			trimmedOrigin = strings.TrimSpace(origins[0])
			if trimmedOrigin == "" {
				w.Header().Add("Vary", "Origin")
				httputil.WriteErrForRequest(w, r, http.StatusForbidden, "origin_not_allowed", "origin not allowed")
				return
			}
		}
		normalized := strings.TrimRight(strings.ToLower(trimmedOrigin), "/")
		openCORS := false
		if normalized != "" {
			if _, ok := allowed[normalized]; ok {
				w.Header().Set("Access-Control-Allow-Origin", trimmedOrigin)
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Add("Vary", "Origin")
			} else if isStandaloneOpenCORSRequest(r, normalized) {
				openCORS = true
				w.Header().Set("Access-Control-Allow-Origin", trimmedOrigin)
				w.Header().Add("Vary", "Origin")
			} else {
				w.Header().Add("Vary", "Origin")
				httputil.WriteErrForRequest(w, r, http.StatusForbidden, "origin_not_allowed", "origin not allowed")
				return
			}
		}
		if r.Method == http.MethodOptions && normalized != "" {
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			if openCORS {
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Request-ID, X-Companion-Version, X-Companion-Build, MCP-Protocol-Version, Mcp-Session-Id")
			} else {
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Request-ID, X-Companion-Version, X-Companion-Build")
			}
			w.Header().Set("Access-Control-Max-Age", "600")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func impersonationMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(withRequestAuthState(r.Context(), joinCookieHeader(r))))
	})
}

func initStandaloneMail() *mail.Service {
	return mail.NewFromEnv()
}

func joinCookieHeader(r *http.Request) string {
	if r == nil {
		return ""
	}
	return strings.TrimSpace(strings.Join(r.Header.Values("Cookie"), "; "))
}

func isWellFormedHTTPOrigin(r *http.Request) bool {
	if r == nil {
		return false
	}
	origins := r.Header.Values("Origin")
	if len(origins) != 1 {
		return false
	}
	origin := strings.TrimSpace(origins[0])
	if origin == "" || strings.EqualFold(origin, "null") {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	return (scheme == "https" || scheme == "http") &&
		u.User == nil && u.Hostname() != "" && !strings.HasSuffix(u.Host, ":") &&
		strings.EqualFold(origin, scheme+"://"+u.Host)
}

func isStandaloneMCPOpenCORSPath(path string) bool {
	switch path {
	case "/api/mcp",
		"/api/oauth/token",
		"/api/oauth/register",
		"/api/oauth/revoke",
		"/.well-known/oauth-protected-resource",
		"/.well-known/oauth-protected-resource/api/mcp",
		"/.well-known/oauth-authorization-server",
		"/.well-known/oauth-authorization-server/api/mcp",
		"/.well-known/openid-configuration",
		"/.well-known/mcp/server-card.json",
		"/.well-known/mcp.json",
		"/.well-known/mcp-registry-auth":
		return true
	default:
		return false
	}
}

func isStandaloneOpenCORSRequest(r *http.Request, normalizedOrigin string) bool {
	path := r.URL.Path
	if isStandaloneMCPOpenCORSPath(path) {
		if !isWellFormedHTTPOrigin(r) {
			return false
		}
		return r.Method == http.MethodOptions || joinCookieHeader(r) == ""
	}
	isExtOrigin := strings.HasPrefix(normalizedOrigin, "chrome-extension://") ||
		strings.HasPrefix(normalizedOrigin, "moz-extension://")
	if !isExtOrigin {
		return false
	}
	if path == "/api/extension/v1/tokens/redeem" {
		return r.Method == http.MethodOptions || (r.Method == http.MethodPost && joinCookieHeader(r) == "")
	}
	if strings.HasPrefix(path, "/api/extension/v1/") {
		if r.Method == http.MethodOptions {
			return true
		}
		auth := strings.TrimSpace(r.Header.Get("Authorization"))
		return strings.HasPrefix(auth, "Bearer ljx_") && joinCookieHeader(r) == ""
	}
	return false
}

type statusWriter struct {
	http.ResponseWriter
	wrote bool
}

func (s *statusWriter) WriteHeader(code int) {
	s.wrote = true
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusWriter) Write(p []byte) (int, error) {
	s.wrote = true
	return s.ResponseWriter.Write(p)
}

func (s *statusWriter) Flush() {
	if f, ok := s.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (s *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h, ok := s.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("response writer does not support hijacking")
	}
	return h.Hijack()
}

func (s *statusWriter) Unwrap() http.ResponseWriter { return s.ResponseWriter }

func scopeMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := logging.WithScope(r.Context(), logging.ScopeJobs)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func rateLimitMiddleware(limiter *ratelimit.Keyed, resolver clientip.Resolver, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" {
			next.ServeHTTP(w, r)
			return
		}
		if !limiter.Allow(resolver.LimitKey(r)) {
			httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "rate_limited", "too many requests")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sw := &statusWriter{ResponseWriter: w}
		defer func() {
			if rec := recover(); rec != nil {
				if rec == http.ErrAbortHandler { //nolint:errorlint // sentinel compare on recover()
					panic(rec)
				}
				slog.ErrorContext(r.Context(), "jobs http handler panic",
					"panic", rec,
					"path", r.URL.Path,
					"stack", string(debug.Stack()),
				)
				if sw.wrote {
					panic(http.ErrAbortHandler)
				}
				httputil.WriteErrForRequest(sw, r, http.StatusInternalServerError, "internal_error", "internal server error")
			}
		}()
		next.ServeHTTP(sw, r)
	})
}

func newLogger(format, level string) *slog.Logger {
	var lvl slog.Level
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "debug":
		lvl = slog.LevelDebug
	case "warn", "warning":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	opts := &slog.HandlerOptions{Level: lvl}
	var base slog.Handler = slog.NewJSONHandler(os.Stdout, opts)
	if format == "text" {
		base = slog.NewTextHandler(os.Stdout, opts)
	}
	return slog.New(logging.NewRedactingHandler(logging.NewContextAttrsHandler(base)))
}
