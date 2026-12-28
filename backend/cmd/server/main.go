// Command server runs Linear Jobs as a standalone HTTP service backed by its
// own Postgres database and serviceauth-authenticated Core Platform HTTP ports.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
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
	jobhub "github.com/LinearBits/linear-job"
	"github.com/LinearBits/linear-job/internal/config"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	defaultReadHeaderTimeout = 10 * time.Second
	defaultReadTimeout       = 30 * time.Second
	defaultWriteTimeout      = 60 * time.Second
	defaultIdleTimeout       = 120 * time.Second
	defaultShutdownTimeout   = 20 * time.Second
	globalRateBurst          = 120
	globalRateWindow         = time.Minute
)

func main() {
	cfg := config.LoadStandalone()
	logger := newLogger(cfg.LogFormat, cfg.LogLevel)
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(logging.WithScope(context.Background(), logging.ScopeJobs), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	if cfg.DatabaseURL == "" {
		slog.ErrorContext(ctx, "DATABASE_URL is required")
		os.Exit(1)
	}
	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		slog.ErrorContext(ctx, "parse DATABASE_URL failed", logging.ErrorAttr(err))
		os.Exit(1)
	}
	if poolCfg.ConnConfig.RuntimeParams == nil {
		poolCfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	poolCfg.ConnConfig.RuntimeParams["search_path"] = "jobs,public"

	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		slog.ErrorContext(ctx, "connect jobs database failed", logging.ErrorAttr(err))
		os.Exit(1)
	}
	defer pool.Close()

	deps := jobcontract.Deps{Pool: pool}
	if cfg.CoreAPIURL != "" && cfg.InternalServiceJWTSecret != "" {
		signer, signErr := serviceauth.NewSigner(cfg.InternalServiceJWTSecret, cfg.ServiceAuthIssuer, 0)
		if signErr != nil {
			slog.ErrorContext(ctx, "configure serviceauth signer failed", logging.ErrorAttr(signErr))
			os.Exit(1)
		}
		client, clientErr := httpport.NewClient(httpport.Config{
			BaseURL:  cfg.CoreAPIURL,
			Signer:   signer,
			Audience: cfg.ServiceAuthAudience,
		})
		if clientErr != nil {
			slog.ErrorContext(ctx, "configure core httpport client failed", logging.ErrorAttr(clientErr))
			os.Exit(1)
		}
		ports := newCorePorts(client)
		deps.Auth = ports
		deps.Profiles = ports
		deps.ProfileLookupPort = client
		deps.UserFileStorePort = client
		deps.LearningEvidence = client
		deps.TechSkills = client
		deps.Entitlements = ports
	} else {
		slog.WarnContext(ctx, "CORE_API_URL or INTERNAL_SERVICE_JWT_SECRET not set; running without Core Platform ports")
	}
	if cfg.OpenAIAPIKey != "" {
		deps.AI = llm.NewServerClientWithModel(cfg.OpenAIAPIKey, cfg.OpenAIModel)
	}
	if cfg.ResendAPIKey != "" {
		sender := mail.NewResendSender(cfg.ResendAPIKey, cfg.ResendFromEmail)
		deps.Mail = mail.NewService(sender, mail.Config{
			From:                cfg.ResendFromEmail,
			ResendWebhookSecret: cfg.ResendWebhookSecret,
			ApplyMailDomain:     cfg.ApplyInboxDomain,
		})
	}

	hub := jobhub.New(deps, jobcontract.Config{HostManagedMCP: false})
	handler := buildHTTPHandler(hub, pool)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: defaultReadHeaderTimeout,
		ReadTimeout:       defaultReadTimeout,
		WriteTimeout:      defaultWriteTimeout,
		IdleTimeout:       defaultIdleTimeout,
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

	select {
	case serveErr := <-errCh:
		if serveErr != nil {
			slog.ErrorContext(ctx, "jobs server failed", logging.ErrorAttr(serveErr))
		}
	case <-ctx.Done():
		slog.InfoContext(ctx, "jobs server shutting down")
	}

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), defaultShutdownTimeout)
	defer cancelShutdown()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.WarnContext(shutdownCtx, "http shutdown error", logging.ErrorAttr(err))
	}
	cancelWorkers()
	workerWG.Wait()
}

func buildHTTPHandler(hub *jobhub.Hub, pool *pgxpool.Pool) http.Handler {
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
	limiter := ratelimit.NewKeyed(globalRateBurst, globalRateWindow)
	return logging.RequestIDMiddleware(false)(
		scopeMiddleware(
			recoverMiddleware(
				rateLimitMiddleware(limiter, mux),
			),
		),
	)
}

func scopeMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := logging.WithScope(r.Context(), logging.ScopeJobs)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func rateLimitMiddleware(limiter *ratelimit.Keyed, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" {
			next.ServeHTTP(w, r)
			return
		}
		if !limiter.Allow(clientip.LimitKey(r)) {
			httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "rate_limited", "too many requests")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.ErrorContext(r.Context(), "jobs http handler panic", "panic", rec, "path", r.URL.Path)
				httputil.WriteErrForRequest(w, r, http.StatusInternalServerError, "internal_error", "internal server error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func newLogger(format, level string) *slog.Logger {
	var lvl slog.Level
	switch level {
	case "debug", "DEBUG":
		lvl = slog.LevelDebug
	case "warn", "WARN":
		lvl = slog.LevelWarn
	case "error", "ERROR":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	opts := &slog.HandlerOptions{Level: lvl}
	var base slog.Handler = slog.NewJSONHandler(os.Stdout, opts)
	if format == "text" {
		base = slog.NewTextHandler(os.Stdout, opts)
	}
	return slog.New(logging.NewContextAttrsHandler(logging.NewRedactingHandler(base)))
}
