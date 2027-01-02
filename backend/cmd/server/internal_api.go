package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	"github.com/LinearBits/linear-bits/shared/logging"
	"github.com/LinearBits/linear-bits/shared/mcp"
	"github.com/LinearBits/linear-bits/shared/serviceauth"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	jobhub "github.com/LinearBits/linear-job"
)

func wrapStandaloneInternalRoutes(base http.Handler, hub *jobhub.Hub, pool *pgxpool.Pool, wiring standaloneWiring) http.Handler {
	if hub == nil || wiring.verifier == nil {
		return base
	}
	internalMux := buildStandaloneInternalMux(hub, pool, wiring.client)
	guard := serviceauth.Middleware(wiring.verifier, func(w http.ResponseWriter, r *http.Request, _ error) {
		httputil.WriteErrForRequest(w, r, http.StatusUnauthorized, "unauthorized", "invalid service token")
	})
	protected := logging.RequestIDMiddleware(true)(scopeMiddleware(recoverMiddleware(guard(internalMux))))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/internal/v1/") {
			protected.ServeHTTP(w, r)
			return
		}
		if base != nil {
			base.ServeHTTP(w, r)
			return
		}
		http.NotFound(w, r)
	})
}

func buildStandaloneInternalMux(hub *jobhub.Hub, pool *pgxpool.Pool, client *httpport.Client) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/internal/v1/people/career-presence", handleInternalCareerPresence(hub))
	mux.HandleFunc("POST /api/internal/v1/people/memberships", handleInternalMemberships(hub))
	mux.HandleFunc("POST /api/internal/v1/search", handleInternalCareerSearch(hub))
	mux.HandleFunc("GET /api/internal/v1/billing/career-value/{id}", handleInternalCareerValue(hub))
	mux.HandleFunc("GET /api/internal/v1/admin/dashboard-metrics", handleInternalDashboardMetrics(hub))
	mux.HandleFunc("GET /api/internal/v1/billing/hosted-draft-usage/{id}", handleInternalHostedDraftUsage(hub, client))
	mux.HandleFunc("GET /api/internal/v1/admin/credits/{id}", handleInternalCreditsGet(hub))
	mux.HandleFunc("POST /api/internal/v1/admin/credits/adjust", handleInternalCreditsAdjust(hub, client))
	mux.HandleFunc("POST /api/internal/v1/admin/credits/grant-monthly", handleInternalCreditsGrantMonthly(hub))
	mux.HandleFunc("GET /api/internal/v1/calendly/ownership-check", handleInternalCalendlyOwnership(hub))
	mux.HandleFunc("POST /api/internal/v1/privacy/export", handleInternalPrivacyExport(hub, pool))
	mux.HandleFunc("POST /api/internal/v1/privacy/erase", handleInternalPrivacyErase(hub, pool))
	mux.HandleFunc("POST /api/internal/v1/mcp/discover", handleInternalMCPDiscover(hub, client))
	mux.HandleFunc("POST /api/internal/v1/mcp/invoke", handleInternalMCPInvoke(hub, client))
	mux.HandleFunc("POST /api/internal/v1/events/erp", handleInternalERPEvent(hub))
	mux.HandleFunc("POST /api/internal/v1/events/webhook", handleInternalWebhook(hub, pool))
	return mux
}

func decodeInternalJSONBody(w http.ResponseWriter, r *http.Request, maxBytes int64, dst any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBytes))
	if err := dec.Decode(dst); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_json", "invalid request body")
		return false
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_json", "unexpected trailing JSON data")
		return false
	}
	return true
}

func handleInternalCareerPresence(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ProfileID string `json:"profile_id"`
		}
		if !decodeInternalJSONBody(w, r, 16<<10, &req) {
			return
		}
		out, err := hub.CareerPresence(r.Context(), strings.TrimSpace(req.ProfileID))
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "career presence lookup failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, out)
	}
}

func handleInternalMemberships(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ProfileIDs []string `json:"profile_ids"`
		}
		if !decodeInternalJSONBody(w, r, 64<<10, &req) {
			return
		}
		out, err := hub.MembershipsForProfiles(r.Context(), req.ProfileIDs)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "membership lookup failed")
			return
		}
		if out == nil {
			out = map[string][]jobcontract.MembershipSummary{}
		}
		httputil.WriteJSON(w, http.StatusOK, out)
	}
}

func handleInternalCareerSearch(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ProfileID string `json:"profile_id"`
			Query     string `json:"query"`
			Limit     int    `json:"limit"`
		}
		if !decodeInternalJSONBody(w, r, 32<<10, &req) {
			return
		}
		hits, err := hub.SearchCareerEntities(r.Context(), strings.TrimSpace(req.ProfileID), req.Query, req.Limit)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "career search failed")
			return
		}
		if hits == nil {
			hits = []jobcontract.CareerSearchHit{}
		}
		httputil.WriteJSON(w, http.StatusOK, hits)
	}
}

func handleInternalCareerValue(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimSpace(r.PathValue("id"))
		val, err := hub.CareerValue(r.Context(), id)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "career value lookup failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, val)
	}
}

func handleInternalDashboardMetrics(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		metrics, err := hub.DashboardMetrics(r.Context())
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "dashboard metrics failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, metrics)
	}
}

func handleInternalHostedDraftUsage(hub *jobhub.Hub, client *httpport.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimSpace(r.PathValue("id"))
		p, err := resolveProfileForInternal(r.Context(), client, id)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "profile lookup failed")
			return
		}
		if p == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "hosted resume draft usage unavailable")
			return
		}
		allowance := hub.HostedResumeDraftUsage(r.Context(), p)
		if allowance == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "hosted resume draft usage unavailable")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, allowance)
	}
}

func handleInternalCreditsGet(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ledger := hub.CreditsLedger()
		if ledger == nil {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "credits_unavailable", "credits ledger unavailable")
			return
		}
		id := strings.TrimSpace(r.PathValue("id"))
		initialGrant, _ := strconv.Atoi(r.URL.Query().Get("initial_grant"))
		bal, err := ledger.GetCreditBalance(r.Context(), id, initialGrant)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credit balance lookup failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, struct {
			Balance int `json:"balance"`
		}{Balance: bal})
	}
}

func handleInternalCreditsAdjust(hub *jobhub.Hub, client *httpport.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ledger := hub.CreditsLedger()
		if ledger == nil {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "credits_unavailable", "credits ledger unavailable")
			return
		}
		var req jobcontract.CreditAdjustmentRequest
		if !decodeInternalJSONBody(w, r, 32<<10, &req) {
			return
		}
		balance, adjusted, err := ledger.AdjustCredits(r.Context(), req.ProfileID, req.Delta, req.Reason, req.RefID, req.InitialGrant)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "credit adjustment failed")
			return
		}
		if adjusted && client != nil && strings.TrimSpace(req.ActorID) != "" && strings.TrimSpace(req.AuditAction) != "" {
			if err := client.RecordAdminAudit(r.Context(), &jobcontract.Profile{ID: req.ActorID}, r, req.AuditAction, req.ProfileID, req.AuditSummary); err != nil {
				slog.WarnContext(r.Context(), "jobs standalone: credit adjustment admin audit dispatch failed",
					"actorId", req.ActorID,
					"profileId", req.ProfileID,
					"action", req.AuditAction,
					"delta", req.Delta,
					"error", err,
				)
			}
		}
		httputil.WriteJSON(w, http.StatusOK, jobcontract.CreditAdjustmentResult{
			Balance:  balance,
			Adjusted: adjusted,
		})
	}
}

func handleInternalCreditsGrantMonthly(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ledger := hub.CreditsLedger()
		if ledger == nil {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "credits_unavailable", "credits ledger unavailable")
			return
		}
		var req struct {
			ProfileID string `json:"profile_id"`
			Allotment int    `json:"allotment"`
			PeriodRef string `json:"period_ref"`
		}
		if !decodeInternalJSONBody(w, r, 16<<10, &req) {
			return
		}
		granted, err := ledger.GrantMonthlyCredits(r.Context(), req.ProfileID, req.Allotment, req.PeriodRef)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "monthly grant failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, struct {
			Granted bool `json:"granted"`
		}{Granted: granted})
	}
}

func handleInternalCalendlyOwnership(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ownerID := strings.TrimSpace(r.URL.Query().Get("owner_id"))
		appID := strings.TrimSpace(r.URL.Query().Get("application_id"))
		jobID := strings.TrimSpace(r.URL.Query().Get("job_id"))
		var (
			owns bool
			err  error
		)
		if appID != "" {
			owns, err = hub.OwnsApplication(r.Context(), ownerID, appID)
		} else if jobID != "" {
			owns, err = hub.OwnsJob(r.Context(), ownerID, jobID)
		}
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "ownership check failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, struct {
			Owns bool `json:"owns"`
		}{Owns: owns})
	}
}

func resolveProfileForInternal(ctx context.Context, client *httpport.Client, profileID string) (*jobcontract.Profile, error) {
	profileID = strings.TrimSpace(profileID)
	if profileID == "" {
		return nil, nil
	}
	if client != nil {
		return client.ProfileByID(ctx, profileID)
	}
	return &jobcontract.Profile{ID: profileID}, nil
}

func handleInternalMCPDiscover(hub *jobhub.Hub, client *httpport.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ProfileID string `json:"profile_id"`
		}
		if !decodeInternalJSONBody(w, r, 16<<10, &req) {
			return
		}
		p, err := resolveProfileForInternal(r.Context(), client, req.ProfileID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "profile lookup failed")
			return
		}
		if !hub.MCPConnectorAllowed(r.Context(), p) {
			httputil.WriteJSON(w, http.StatusOK, httpport.RemoteMCPContribution{Tools: []mcp.RemoteTool{}})
			return
		}
		contrib := hub.MCPContribution(r.Context(), p)
		remote := httpport.RemoteMCPContribution{
			Resources:         contrib.Resources,
			ResourceTemplates: contrib.ResourceTemplates,
			Prompts:           contrib.Prompts,
		}
		remote.Tools = make([]mcp.RemoteTool, 0, len(contrib.Tools))
		for _, tool := range contrib.Tools {
			inRaw, _ := json.Marshal(tool.InputSchema)
			var outRaw json.RawMessage
			if tool.OutputSchema != nil {
				outRaw, _ = json.Marshal(tool.OutputSchema)
			}
			remote.Tools = append(remote.Tools, mcp.RemoteTool{
				Name:         tool.Name,
				Title:        tool.Title,
				Description:  tool.Description,
				InputSchema:  inRaw,
				OutputSchema: outRaw,
				Annotations:  tool.Annotations,
			})
		}
		httputil.WriteJSON(w, http.StatusOK, remote)
	}
}

func handleInternalMCPInvoke(hub *jobhub.Hub, client *httpport.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Op        string         `json:"op"`
			ProfileID string         `json:"profile_id"`
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if !decodeInternalJSONBody(w, r, 128<<10, &req) {
			return
		}
		p, err := resolveProfileForInternal(r.Context(), client, req.ProfileID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "profile lookup failed")
			return
		}
		if !hub.MCPConnectorAllowed(r.Context(), p) {
			httputil.WriteJSON(w, http.StatusOK, mcp.CallResult{
				Content: []mcp.ContentBlock{{Type: "text", Text: "Jobs MCP connector is not available for this account."}},
				IsError: true,
			})
			return
		}
		if req.Op != "" && req.Op != "tool" && req.Op != "tools/call" {
			httputil.WriteJSON(w, http.StatusOK, mcp.CallResult{
				Content: []mcp.ContentBlock{{Type: "text", Text: "Unsupported Jobs MCP operation: " + req.Op}},
				IsError: true,
			})
			return
		}
		contrib := hub.MCPContribution(r.Context(), p)
		for _, tool := range contrib.Tools {
			if tool.Name != req.Name || tool.Run == nil {
				continue
			}
			val, runErr := tool.Run(r.Context(), req.Arguments)
			if runErr != nil {
				msg := "Jobs MCP tool failed."
				var safe mcp.UserError
				if errors.As(runErr, &safe) {
					msg = safe.Error()
				} else {
					slog.WarnContext(r.Context(), "jobs standalone: MCP tool error", "tool", req.Name, "error", runErr)
				}
				httputil.WriteJSON(w, http.StatusOK, mcp.CallResult{
					Content: []mcp.ContentBlock{{Type: "text", Text: msg}},
					IsError: true,
				})
				return
			}
			if rich, ok := val.(mcp.CallResult); ok {
				httputil.WriteJSON(w, http.StatusOK, rich)
				return
			}
			if richPtr, ok := val.(*mcp.CallResult); ok && richPtr != nil {
				httputil.WriteJSON(w, http.StatusOK, *richPtr)
				return
			}
			raw, _ := json.Marshal(val)
			httputil.WriteJSON(w, http.StatusOK, mcp.CallResult{
				Content:           []mcp.ContentBlock{{Type: "text", Text: string(raw)}},
				StructuredContent: raw,
			})
			return
		}
		httputil.WriteJSON(w, http.StatusOK, mcp.CallResult{
			Content: []mcp.ContentBlock{{Type: "text", Text: "Unknown Jobs MCP tool: " + req.Name}},
			IsError: true,
		})
	}
}

func handleInternalERPEvent(hub *jobhub.Hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			EventType string `json:"event_type"`
			TenantID  string `json:"tenant_id"`
			EntityID  string `json:"entity_id"`
		}
		if !decodeInternalJSONBody(w, r, 32<<10, &req) {
			return
		}
		hub.HandleERPEvent(r.Context(), req.EventType, req.TenantID, req.EntityID)
		w.WriteHeader(http.StatusNoContent)
	}
}

func handleInternalWebhook(hub *jobhub.Hub, pool *pgxpool.Pool) http.HandlerFunc {
	var ops internalWebhookOps
	if pool != nil {
		ops.recordDelivery = func(ctx context.Context, eventID, topic string) (bool, error) {
			var inserted string
			err := pool.QueryRow(ctx,
				`INSERT INTO jobs.inbound_webhook_deliveries (event_id, topic)
				 VALUES ($1, $2)
				 ON CONFLICT (event_id) DO NOTHING
				 RETURNING event_id`,
				eventID, topic,
			).Scan(&inserted)
			if errors.Is(err, pgx.ErrNoRows) {
				return false, nil
			}
			if err != nil {
				return false, err
			}
			return inserted != "", nil
		}
		ops.deleteDelivery = func(ctx context.Context, eventID, topic string) error {
			_, err := pool.Exec(ctx,
				`DELETE FROM jobs.inbound_webhook_deliveries
				 WHERE event_id = $1 AND topic = $2`,
				eventID, topic,
			)
			return err
		}
	}
	ops.eraseProfile = func(ctx context.Context, profileID string, verifiedEmail string) error {
		return eraseProfileData(ctx, hub, pool, profileID, verifiedEmail)
	}
	return handleInternalWebhookWithOps(ops)
}

type internalWebhookOps struct {
	recordDelivery func(ctx context.Context, eventID, topic string) (bool, error)
	deleteDelivery func(ctx context.Context, eventID, topic string) error
	eraseProfile   func(ctx context.Context, profileID string, verifiedEmail string) error
}

func webhookEraseEmail(topLevelVerifiedEmail, topLevelEmail string, payload json.RawMessage) string {
	for _, v := range []string{topLevelVerifiedEmail, topLevelEmail} {
		if trimmed := strings.TrimSpace(v); trimmed != "" {
			return trimmed
		}
	}
	if len(payload) == 0 {
		return ""
	}
	var p struct {
		VerifiedEmail string `json:"verified_email"`
		Email         string `json:"email"`
	}
	if err := json.Unmarshal(payload, &p); err != nil {
		return ""
	}
	if trimmed := strings.TrimSpace(p.VerifiedEmail); trimmed != "" {
		return trimmed
	}
	return strings.TrimSpace(p.Email)
}

func handleInternalWebhookWithOps(ops internalWebhookOps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ID            int64           `json:"id"`
			Topic         string          `json:"topic"`
			ProfileID     string          `json:"profile_id"`
			VerifiedEmail string          `json:"verified_email"`
			Email         string          `json:"email"`
			Payload       json.RawMessage `json:"payload"`
			OccurredAt    time.Time       `json:"occurred_at"`
		}
		if !decodeInternalJSONBody(w, r, 256<<10, &body) {
			return
		}
		eventID := strings.TrimSpace(r.Header.Get("X-Event-ID"))
		if eventID == "" && body.ID > 0 {
			eventID = strconv.FormatInt(body.ID, 10)
		}
		topic := strings.TrimSpace(r.Header.Get("X-Event-Topic"))
		if topic == "" {
			topic = strings.TrimSpace(body.Topic)
		}
		if eventID == "" || topic == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_event", "event id and topic are required")
			return
		}
		recorded := false
		if ops.recordDelivery != nil {
			inserted, err := ops.recordDelivery(r.Context(), eventID, topic)
			if err != nil {
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "webhook idempotency check failed")
				return
			}
			if !inserted {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			recorded = true
		}
		if topic == "account.erased" && strings.TrimSpace(body.ProfileID) != "" && ops.eraseProfile != nil {
			verifiedEmail := webhookEraseEmail(body.VerifiedEmail, body.Email, body.Payload)
			if err := ops.eraseProfile(r.Context(), strings.TrimSpace(body.ProfileID), verifiedEmail); err != nil {
				if recorded && ops.deleteDelivery != nil {
					cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
					if delErr := ops.deleteDelivery(cleanupCtx, eventID, topic); delErr != nil {
						slog.WarnContext(r.Context(), "jobs standalone: failed to release webhook delivery row after erasure error",
							"eventId", eventID,
							"topic", topic,
							"error", delErr,
						)
					}
					cancel()
				}
				httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "erasure webhook failed")
				return
			}
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
