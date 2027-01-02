// Package jobhub is the Linear Jobs runtime: the job board and job-hunt hub,
// the résumé studio, the employer workspace, the browser extension API and the
// apply-inbox webhook. It mounts into Linear Pad via shared/jobcontract on
// Pad's sessions, Pad's database (the jobs schema) and Pad's plan catalog.
package jobhub

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/employer"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/privateworkspace"
	"github.com/LinearBits/linear-job/jobs"
	"github.com/LinearBits/linear-job/mailinbound"
	"github.com/LinearBits/linear-job/notify"
	"github.com/LinearBits/linear-job/resume"
)

// Aliases keep existing tests and callers ergonomic while satisfying jobcontract.Runtime directly.
type (
	Authenticator   = jobcontract.HubAuthenticator
	Config          = jobcontract.Config
	Deps            = jobcontract.Deps
	Worker          = jobcontract.Worker
	CareerSearchHit = jobcontract.CareerSearchHit
)

// Hub composes the Jobs handlers and background workers.
type Hub struct {
	flags         jobcontract.FeatureGate
	auth          jobcontract.HubAuthenticator
	profiles      jobcontract.ProfileStore
	profileLookup jobcontract.ProfileLookupPort
	db            *database.DB
	ai            *resumeopenai.Client
	mail          *mail.Service
	cfg           Config

	jobsRepo  *jobs.Repository
	jobs      *jobs.Handler
	resumes   *resume.Handler
	employer  *employer.Handler
	mailIn    *mailinbound.Handler
	workspace privateworkspace.Workspace
}

// New wires the Jobs handlers onto Pad's host services.
func New(deps Deps, cfg Config) *Hub {
	var db *database.DB
	if deps.Pool != nil {
		db = database.NewDB(deps.Pool)
	}
	var profileLookup jobcontract.ProfileLookupPort
	if deps.ProfileLookup != nil {
		profileLookup = deps.ProfileLookup
	} else {
		profileLookup = deps.ProfileLookupPort
	}
	jobsRepo := jobs.NewRepository(db)
	jobsRepo.SetProfileLookupPort(profileLookup)
	jobsRepo.SetLearningEvidenceReader(deps.LearningEvidence)
	resumeRepo := resume.NewRepository(db)
	resumeRepo.SetProfileLookupPort(profileLookup)
	if deps.UserFiles != nil {
		resumeRepo.SetUserFileStore(deps.UserFiles)
	} else if deps.UserFileStorePort != nil {
		resumeRepo.SetUserFileStorePort(deps.UserFileStorePort)
	}
	resumeRepo.SetLearningEvidenceReader(deps.LearningEvidence)

	var hubAuth jobcontract.HubAuthenticator
	if deps.Auth != nil {
		if ha, ok := deps.Auth.(jobcontract.HubAuthenticator); ok {
			hubAuth = ha
		} else {
			hubAuth = authWithoutImpersonation{Authenticator: deps.Auth}
		}
	}

	jobsHandler := jobs.NewHandler(jobsRepo, deps.Auth, resumeRepo, deps.Profiles, deps.AI, deps.Mail)
	jobsHandler.SetEntitlementEngine(deps.Entitlements)
	jobsHandler.SetApplicationEventBus(jobs.NewApplicationEventBus())
	jobsHandler.RequireExtensionVersion(jobs.MinExtensionVersionFromEnv())
	if deps.TechSkills != nil {
		jobsHandler.SetSkillPrepLookup(deps.TechSkills)
	}
	hub := &Hub{}
	jobsHandler.SetConnectorAudience(hub.connectorAudience)
	if cfg.HostManagedMCP {
		jobsHandler.SetHostManagedMCP(true)
	}
	if deps.AdminAudit != nil {
		jobsHandler.SetAdminAuditor(jobs.AdminAuditor(deps.AdminAudit))
	}

	resumeHandler := resume.NewHandler(resumeRepo, deps.Profiles, deps.Auth, deps.AI)
	jobsHandler.SetResumeUploader(resumeHandler)
	resumeHandler.SetEntitlementEngine(deps.Entitlements)
	resumeHandler.SetHostedDraftPilot(deps.HostedDraftSpendGuard)
	if deps.HostedDraftSpendGuard != nil {
		jobsHandler.SetHostedCoverLetterPilot(resumeHandler)
	}
	resumeHandler.SetEncyclopedia(func(ctx context.Context) bool {
		return jobcontract.FlagEnabled(ctx, hub.flags, jobcontract.FlagTech)
	})
	resumeHandler.SetPythonParserClient(resume.NewPythonParserClientFromEnv())
	if deps.TechSkills != nil {
		resumeHandler.SetSkillPrepProvider(deps.TechSkills)
	}

	employerRepo := employer.NewRepository(db)
	employerRepo.SetResumeSource(resumeRepo)
	if deps.ProfileLookup != nil {
		employerRepo.SetProfileLookup(deps.ProfileLookup)
	} else if deps.ProfileLookupPort != nil {
		employerRepo.SetProfileLookupPort(deps.ProfileLookupPort)
	}
	employerHandler := employer.NewHandler(employerRepo, deps.Auth, deps.Mail)
	employerHandler.SetResumeRenderer(resume.BuildResumePDF)
	employerHandler.SetApplyLimit(jobsHandler.ApplyLimit)
	employerHandler.SetApplyLimitWithUndo(jobsHandler.ApplyLimitWithUndo)

	mailIn := mailinbound.NewHandler(deps.Mail, jobsRepo, deps.Profiles, deps.AI)
	mailIn.SetApplicationChangeHook(func(ctx context.Context, profileID, applicationID string) {
		jobsHandler.PublishApplicationChange(ctx, profileID, applicationID, jobs.ApplicationChangeSourceMail)
	})

	*hub = Hub{
		auth:          hubAuth,
		profiles:      deps.Profiles,
		profileLookup: profileLookup,
		db:            db,
		ai:            deps.AI,
		mail:          deps.Mail,
		cfg:           cfg,
		jobsRepo:      jobsRepo,
		jobs:          jobsHandler,
		resumes:       resumeHandler,
		employer:      employerHandler,
		mailIn:        mailIn,
		workspace:     privateworkspace.New(deps.Auth, deps.PrivateWorkspace, privateworkspace.NewFollowUpRepository(db)),
	}
	return hub
}

type authWithoutImpersonation struct {
	jobcontract.Authenticator
}

func (authWithoutImpersonation) IsImpersonating(context.Context) bool { return false }

// Mounted reports that this embedded Jobs hub is constructed and active.
func (h *Hub) Mounted() bool { return h != nil }

// SetERPHiring wires the embedded ERP that linked employer organizations
// mirror their postings and applicants into.
func (h *Hub) SetERPHiring(port jobcontract.ERPHiring) {
	if h != nil {
		h.employer.SetERPHiring(port)
	}
}

// HandleERPEvent brings an ERP hire of a mirrored applicant back to Jobs.
func (h *Hub) HandleERPEvent(ctx context.Context, eventType, tenantID, entityID string) {
	if h == nil || !h.moduleActive(jobcontract.FlagJobsHiring)(ctx) {
		return
	}
	h.employer.ERPSync().HandleERPEvent(ctx, eventType, tenantID, entityID)
}

// ReconcileERPHiring runs one pass of the jobs-erp-sync reconcile now.
func (h *Hub) ReconcileERPHiring(ctx context.Context) {
	if h == nil || !h.moduleActive(jobcontract.FlagJobsHiring)(ctx) {
		return
	}
	h.employer.ERPSync().Reconcile(ctx)
}

// CareerPresence is a member's Jobs footprint, for the People view.
func (h *Hub) CareerPresence(ctx context.Context, profileID string) (jobcontract.CareerPresence, error) {
	if h == nil || h.employer == nil {
		return jobcontract.CareerPresence{}, nil
	}
	return h.employer.CareerPresence(ctx, profileID)
}

// MembershipsForProfiles reads several members' employer memberships.
func (h *Hub) MembershipsForProfiles(ctx context.Context, profileIDs []string) (map[string][]jobcontract.MembershipSummary, error) {
	if h == nil || h.employer == nil {
		return map[string][]jobcontract.MembershipSummary{}, nil
	}
	return h.employer.MembershipsForProfiles(ctx, profileIDs)
}

// CreditsLedger is the Jobs apply-credit ledger, for the admin console.
func (h *Hub) CreditsLedger() jobcontract.CreditsLedger {
	if h == nil || h.jobsRepo == nil {
		return nil
	}
	return h.jobsRepo
}

// OwnsApplication reports whether applicationID belongs to ownerID.
func (h *Hub) OwnsApplication(ctx context.Context, ownerID, applicationID string) (bool, error) {
	if h == nil {
		return false, nil
	}
	return LinkOwnership{DB: h.db}.OwnsApplication(ctx, ownerID, applicationID)
}

// OwnsJob reports whether ownerID tracks or administers jobID.
func (h *Hub) OwnsJob(ctx context.Context, ownerID, jobID string) (bool, error) {
	if h == nil {
		return false, nil
	}
	return LinkOwnership{DB: h.db}.OwnsJob(ctx, ownerID, jobID)
}

// SetFeatureGate wires the release-flag gate.
func (h *Hub) SetFeatureGate(flags jobcontract.FeatureGate) {
	if h == nil {
		return
	}
	h.flags = flags
	if h.jobs != nil {
		h.jobs.SetMCPFlags(flags)
	}
}

func (h *Hub) SetMCPProvider(provider jobcontract.MCPProvider) {
	if h == nil || h.jobs == nil {
		return
	}
	h.jobs.SetMCPProvider(provider)
}

func (h *Hub) MCPContribution(ctx context.Context, p *jobcontract.Profile) jobcontract.MCPContribution {
	if h == nil || h.jobs == nil {
		return jobcontract.MCPContribution{}
	}
	contrib := h.jobs.MCPContribution(ctx, p)
	if p != nil && h.workspace.IsAdmin(ctx, p) {
		contrib.Tools = append(contrib.Tools, h.privateWorkspaceMCPTools(p)...)
	}
	return contrib
}

func privateWorkspaceMCPErr(err error) error {
	switch {
	case errors.Is(err, privateworkspace.ErrNotFound):
		return mcp.UserError("Private workspace tracker not found.")
	case errors.Is(err, privateworkspace.ErrConflict):
		return mcp.UserError("Private tracker changed elsewhere. Reload get_private_follow_ups and retry.")
	case errors.Is(err, privateworkspace.ErrInvalid):
		return mcp.UserError("Invalid private tracker payload.")
	case errors.Is(err, privateworkspace.ErrUnavailable):
		return mcp.UserError("Private tracker is temporarily unavailable.")
	default:
		return err
	}
}

func (h *Hub) privateWorkspaceMCPTools(p *jobcontract.Profile) []mcp.Tool {
	return []mcp.Tool{
		{
			Scope:       "jobs:private:read",
			Name:        "get_private_follow_ups",
			Title:       "Read private follow-up tracker",
			Description: "Decrypt and return the designated admin's private follow-up tracker snapshot and current revision.",
			InputSchema: mcp.Input(nil),
			Annotations: mcp.ReadOnly(),
			Run: func(ctx context.Context, _ map[string]any) (any, error) {
				snap, err := h.workspace.LoadTrackerForAdmin(ctx, p)
				if err != nil {
					return nil, privateWorkspaceMCPErr(err)
				}
				return snap, nil
			},
		},
		{
			Scope:       "jobs:private:read",
			Name:        "get_private_reminders",
			Title:       "Check private follow-up reminders",
			Description: "Count due and overdue private follow-ups for a calendar date (YYYY-MM-DD).",
			InputSchema: mcp.Input(mcp.Fields{
				"today": mcp.Text("Calendar date in YYYY-MM-DD format.", 10),
			}, "today"),
			Annotations: mcp.ReadOnly(),
			Run: func(ctx context.Context, args map[string]any) (any, error) {
				today, _ := args["today"].(string)
				rem, err := h.workspace.RemindersForAdmin(ctx, p, today)
				if err != nil {
					return nil, privateWorkspaceMCPErr(err)
				}
				return rem, nil
			},
		},
		{
			Scope:       "jobs:private:write",
			Name:        "save_private_follow_ups",
			Title:       "Update private follow-up tracker",
			Description: "Validate, encrypt, and save an updated private follow-up tracker snapshot using optimistic revision locking. Confirm changes before calling.",
			InputSchema: mcp.Input(mcp.Fields{
				"fileId":   mcp.Text("Manifest file ID from get_private_follow_ups.", 32),
				"sha256":   mcp.Text("Manifest file SHA-256 from get_private_follow_ups.", 64),
				"revision": mcp.Integer(0, 1000000000),
				"state":    mcp.AnyObject("Full tracker state object (version, applications, changes)."),
			}, "fileId", "sha256", "revision", "state"),
			Annotations: mcp.Hints{Destructive: false, Idempotent: true, OpenWorld: false},
			Run: func(ctx context.Context, args map[string]any) (any, error) {
				raw, err := json.Marshal(args)
				if err != nil {
					return nil, mcp.UserError("Invalid private tracker payload.")
				}
				nextRev, err := h.workspace.SaveTrackerForAdmin(ctx, p, raw)
				if err != nil {
					return nil, privateWorkspaceMCPErr(err)
				}
				return map[string]any{"revision": nextRev}, nil
			},
		},
	}
}

func (h *Hub) MCPConnectorAllowed(ctx context.Context, p *jobcontract.Profile) bool {
	if h == nil || h.jobs == nil {
		return false
	}
	return h.jobs.MCPConnectorAllowed(ctx, p)
}

// SetFileStore wires the media store that keeps uploaded résumé originals,
// applicant photos, AI Apply page captures, and employer submission résumés.
func (h *Hub) SetFileStore(store jobcontract.FileStore) {
	if h != nil && store != nil {
		h.resumes.SetFileStore(store)
		h.jobs.SetFileStore(store)
		h.employer.SetFileStore(store)
	}
}

// PurgeStoredFiles deletes a member's objects in media storage ahead of erasure.
func (h *Hub) PurgeStoredFiles(ctx context.Context, profileID string) {
	if h != nil {
		h.resumes.PurgeStoredFiles(ctx, profileID)
		h.jobs.PurgeAIApplyScreenshots(ctx, profileID)
		h.jobs.PurgeApplicantPhoto(ctx, profileID)
		h.employer.PurgeSubmittedResumes(ctx, profileID)
	}
}

// Register mounts every Jobs route on mux, each behind the guard.
func (h *Hub) Register(mux httproute.Router) {
	if h == nil {
		return
	}
	member := memberRouter{mux: mux, hub: h}
	h.jobs.Register(member)
	h.jobs.RegisterExtensionConnection(member, publicRouter{mux: mux, hub: h})
	h.resumes.Register(member)
	h.employer.Register(member)
	h.workspace.Register(mux, func(next http.HandlerFunc) http.HandlerFunc {
		// The member preview guard also admits extension tokens. This surface
		// always checks the designated administrator's session, even in preview.
		released := h.releaseGuard(next)
		return withJobsScope(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "private, no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
			w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
			w.Header().Set("Referrer-Policy", "no-referrer")
			released(w, r)
		})
	})
	h.mailIn.Register(guardedRouter{mux: mux, guard: h.releaseGuard})
}

// publicRouter mounts routes with no session, such as redeeming a pairing
// code, behind the release and module flags only.
type publicRouter struct {
	mux httproute.Router
	hub *Hub
}

func (p publicRouter) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	p.mux.HandleFunc(pattern, withJobsScope(p.hub.releaseGuard(p.hub.moduleGuard(pattern, handler))))
}

func (p publicRouter) Handle(pattern string, handler http.Handler) {
	p.HandleFunc(pattern, handler.ServeHTTP)
}

func (p publicRouter) WithRouteOptions(opts ...httproute.Option) httproute.Router {
	p.mux = httproute.With(p.mux, opts...)
	return p
}

func (h *Hub) active(ctx context.Context) bool {
	return jobcontract.FlagEnabled(ctx, h.flags, jobcontract.FlagJobs)
}

func (h *Hub) HostedResumeDraftUsage(ctx context.Context, p *jobcontract.Profile) *jobcontract.Allowance {
	if h == nil || !h.moduleActive(jobcontract.FlagJobsResumes)(ctx) || !h.connectorAudience(ctx, p) {
		return nil
	}
	return h.resumes.HostedDraftUsage(ctx, p)
}

// Workers lists the lean, user-driven Jobs background loops.
// Zero-crawl Career OS: no ATS/feed polling, catalog embeddings, ingest scoring,
// job-board autopilot, salary snapshot recompute, or crawled-catalog alert loops.
func (h *Hub) Workers() []Worker {
	if h == nil || h.db == nil {
		return nil
	}
	workers := []Worker{
		{Name: "jobs-admin-tasks", Run: func(ctx context.Context) { h.jobs.AwaitBackgroundTasks(ctx) }},
		{Name: "jobs-pipeline-lifecycle", Run: func(ctx context.Context) { h.jobs.RunPipelineLifecycleWorker(ctx, h.active) }},
		{Name: "jobs-email-apply", Run: func(ctx context.Context) {
			h.jobs.RunEmailApplyWorker(ctx, h.moduleActive(jobcontract.FlagJobsAiApply))
		}},
		{Name: "jobs-ai-apply-sweep", Run: func(ctx context.Context) {
			h.jobs.RunAIApplySweepWorker(ctx, h.moduleActive(jobcontract.FlagJobsAiApply))
		}},
		{Name: "jobs-apply-identity", Run: func(ctx context.Context) {
			h.jobs.RunApplyIdentityWorker(ctx, h.moduleActive(jobcontract.FlagJobsAiApply))
		}},
		{Name: "jobs-interview-reminders", Run: func(ctx context.Context) {
			h.jobs.RunInterviewReminderWorker(ctx, h.moduleActive(jobcontract.FlagJobsInterviews))
		}},
		{Name: "jobs-in-progress-reminders", Run: func(ctx context.Context) {
			h.jobs.RunInProgressReminderWorker(ctx, h.active)
		}},
		{Name: "jobs-company-stats-sync", Run: func(ctx context.Context) {
			h.jobs.RunCompanyStatsWorker(ctx, h.active)
		}},
		{Name: "jobs-mail-forward", Run: func(ctx context.Context) { h.mailIn.RunForwardWorker(ctx, h.moduleActive(jobcontract.FlagJobsInbox)) }},
		{Name: "jobs-telegram", Run: func(ctx context.Context) {
			jobs.StartTelegramWorker(ctx, h.jobs, h.moduleActive(jobcontract.FlagJobsConnectors))
		}},
		{Name: "jobs-resume-recovery", Run: func(ctx context.Context) {
			h.resumes.StartProcessingRecovery(ctx)
			h.resumes.AwaitBackgroundTasks(ctx)
		}},
		{Name: "jobs-erp-sync", Run: func(ctx context.Context) {
			h.employer.ERPSync().RunReconcileWorker(ctx, h.moduleActive(jobcontract.FlagJobsHiring))
		}},
	}
	if h.mail != nil && h.mail.Available() {
		if outbox := notify.NewWorkerWithDB(h.db, h.mail, h.profileLookup); outbox != nil {
			workers = append(workers, Worker{Name: "jobs-notification-email", Run: func(ctx context.Context) { outbox.Run(ctx, h.active) }})
		}
	}
	return workers
}
