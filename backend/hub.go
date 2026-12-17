// Package jobhub is the Linear Jobs runtime: the job board and job-hunt hub,
// the résumé studio, the employer workspace, the browser extension API and the
// apply-inbox webhook. It mounts into Linear Pad via shared/jobcontract on
// Pad's sessions, Pad's database (the linear_job schema) and Pad's plan catalog.
package jobhub

import (
	"context"
	"log/slog"
	"net/http"
	"runtime/debug"
	"sync"
	"time"

	"github.com/LinearBits/linear-job/employer"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-job/mailinbound"
	"github.com/LinearBits/linear-job/notify"
	"github.com/LinearBits/linear-job/resume"
	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/padml"
	"github.com/LinearBits/linear-bits/shared/safe"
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
	flags     jobcontract.FeatureGate
	auth      jobcontract.HubAuthenticator
	profiles  jobcontract.ProfileStore
	db        *database.DB
	ai        *resumeopenai.Client
	embedding jobs.Embedder
	mail      *mail.Service
	cfg       Config

	jobsRepo  *jobs.Repository
	jobs      *jobs.Handler
	resumes   *resume.Handler
	employer  *employer.Handler
	mailIn    *mailinbound.Handler
	workspace privateWorkspace
}

// New wires the Jobs handlers onto Pad's host services.
func New(deps Deps, cfg Config) *Hub {
	var db *database.DB
	if deps.Pool != nil {
		db = database.NewDB(deps.Pool)
	}
	jobsRepo := jobs.NewRepository(db)
	resumeRepo := resume.NewRepository(db)
	ml := padml.New(padml.ConfigFromEnv())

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
	jobsHandler.SetPadML(jobs.PadRoles{Client: ml})
	jobsHandler.SetPriorityAlertSources(cfg.PriorityAlertSources)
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
	resumeHandler.SetEntitlementEngine(deps.Entitlements)
	resumeHandler.SetHostedDraftPilot(deps.HostedDraftSpendGuard)
	if deps.HostedDraftSpendGuard != nil {
		jobsHandler.SetHostedCoverLetterPilot(resumeHandler)
	}
	resumeHandler.SetPythonParserClient(resume.NewPythonParserClientFromEnv())
	resumeHandler.SetMappingChangedHook(jobsHandler.OnResumeMappingChanged)
	if deps.TechSkills != nil {
		resumeHandler.SetSkillPrepProvider(deps.TechSkills)
	}

	ingest.SetITOnly(cfg.ITOnly)
	ingest.SetIngestEnabled(cfg.IngestEnabled)
	ingest.SetPadMLClient(ml)

	employerRepo := employer.NewRepository(db)
	employerRepo.SetResumeSource(resumeRepo)
	employerHandler := employer.NewHandler(employerRepo, deps.Auth, deps.Mail)
	employerHandler.SetResumeRenderer(resume.BuildResumePDF)

	*hub = Hub{
		auth:      hubAuth,
		profiles:  deps.Profiles,
		db:        db,
		ai:        deps.AI,
		embedding: deps.AI,
		mail:      deps.Mail,
		cfg:       cfg,
		jobsRepo:  jobsRepo,
		jobs:      jobsHandler,
		resumes:   resumeHandler,
		employer:  employerHandler,
		mailIn:    mailinbound.NewHandler(deps.Mail, jobsRepo, deps.Profiles, deps.AI),
		workspace: newPrivateWorkspace(deps.Auth, deps.PrivateWorkspace, privateFollowUpRepository{db}),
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
	return h.employer.CareerPresence(ctx, profileID)
}

// MembershipsForProfiles reads several members' employer memberships.
func (h *Hub) MembershipsForProfiles(ctx context.Context, profileIDs []string) (map[string][]jobcontract.MembershipSummary, error) {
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

func (h *Hub) SetEmbeddingClient(embedding jobcontract.Embedder) {
	if h != nil && embedding != nil && embedding.Enabled() {
		h.embedding = embedding
		h.jobs.SetEmbeddingClient(embedding)
	}
}

// SetFeatureGate wires the release-flag gate.
func (h *Hub) SetFeatureGate(flags jobcontract.FeatureGate) {
	h.flags = flags
	if h.jobs != nil {
		h.jobs.SetMCPFlags(flags)
	}
}

func (h *Hub) SetMCPProvider(provider jobcontract.MCPProvider) {
	h.jobs.SetMCPProvider(provider)
}

func (h *Hub) MCPContribution(ctx context.Context, p *jobcontract.Profile) jobcontract.MCPContribution {
	if h == nil || h.jobs == nil {
		return jobcontract.MCPContribution{}
	}
	return h.jobs.MCPContribution(ctx, p)
}

func (h *Hub) MCPConnectorAllowed(ctx context.Context, p *jobcontract.Profile) bool {
	if h == nil || h.jobs == nil {
		return false
	}
	return h.jobs.MCPConnectorAllowed(ctx, p)
}

// SetFileStore wires the media store that keeps uploaded résumé originals
// and AI Apply page captures.
func (h *Hub) SetFileStore(store jobcontract.FileStore) {
	if h != nil && store != nil {
		h.resumes.SetFileStore(store)
		h.jobs.SetFileStore(store)
	}
}

// PurgeStoredFiles deletes a member's objects in media storage ahead of erasure.
func (h *Hub) PurgeStoredFiles(ctx context.Context, profileID string) {
	if h != nil {
		h.resumes.PurgeStoredFiles(ctx, profileID)
		h.jobs.PurgeAIApplyScreenshots(ctx, profileID)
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
	h.registerPrivateWorkspace(mux)
	h.mailIn.Register(guardedRouter{mux: mux, guard: h.releaseGuard})
}

// publicRouter mounts routes with no session, such as redeeming a pairing
// code, behind the release and module flags only.
type publicRouter struct {
	mux httproute.Router
	hub *Hub
}

func (p publicRouter) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	p.mux.HandleFunc(pattern, p.hub.releaseGuard(p.hub.moduleGuard(pattern, handler)))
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

// Workers lists the Jobs background loops.
func (h *Hub) Workers() []Worker {
	if h == nil || h.db == nil {
		return nil
	}
	workers := []Worker{
		{Name: "jobs-it-sweep", Run: func(ctx context.Context) { ingest.RunITSweepWorker(ctx, h.db, h.active) }},
		{Name: "jobs-normalize", Run: func(ctx context.Context) { ingest.RunNormalizeWorker(ctx, h.db, h.active) }},
		{Name: "jobs-admin-tasks", Run: func(ctx context.Context) { h.jobs.AwaitBackgroundTasks(ctx) }},
		{Name: "jobs-pipeline-lifecycle", Run: func(ctx context.Context) { h.jobs.RunPipelineLifecycleWorker(ctx, h.active) }},
		{Name: "jobs-salary-snapshots", Run: func(ctx context.Context) {
			h.jobs.RunSalaryInsightsRefresher(ctx, h.moduleActive(jobcontract.FlagJobsMarket))
		}},
		{Name: "jobs-alerts", Run: func(ctx context.Context) { jobs.StartAlertsWorker(ctx, h.jobs, h.active) }},
		{Name: "jobs-email-apply", Run: func(ctx context.Context) { h.jobs.RunEmailApplyWorker(ctx, h.moduleActive(jobcontract.FlagJobsAiApply)) }},
		{Name: "jobs-ai-apply-sweep", Run: func(ctx context.Context) { h.jobs.RunAIApplySweepWorker(ctx, h.moduleActive(jobcontract.FlagJobsAiApply)) }},
		{Name: "jobs-apply-identity", Run: func(ctx context.Context) {
			h.jobs.RunApplyIdentityWorker(ctx, h.moduleActive(jobcontract.FlagJobsAiApply))
		}},
		{Name: "jobs-interview-reminders", Run: func(ctx context.Context) {
			h.jobs.RunInterviewReminderWorker(ctx, h.moduleActive(jobcontract.FlagJobsInterviews))
		}},
		{Name: "jobs-mail-forward", Run: func(ctx context.Context) { h.mailIn.RunForwardWorker(ctx, h.moduleActive(jobcontract.FlagJobsInbox)) }},
		{Name: "jobs-telegram", Run: func(ctx context.Context) {
			jobs.StartTelegramWorker(ctx, h.jobs, h.moduleActive(jobcontract.FlagJobsConnectors))
		}},
		{Name: "jobs-resume-recovery", Run: func(ctx context.Context) {
			h.resumes.StartProcessingRecovery(ctx)
			<-ctx.Done()
		}},
		{Name: "jobs-erp-sync", Run: func(ctx context.Context) {
			h.employer.ERPSync().RunReconcileWorker(ctx, h.moduleActive(jobcontract.FlagJobsHiring))
		}},
	}
	if len(jobs.NormalizePriorityAlertSources(h.cfg.PriorityAlertSources)) > 0 {
		workers = append(workers, Worker{Name: "jobs-priority-alerts", Run: func(ctx context.Context) {
			jobs.StartPriorityAlertsWorker(ctx, h.jobs, h.active)
		}})
	}
	if h.mail != nil && h.mail.Available() {
		if outbox := notify.NewWorker(h.db.Pool(), h.mail); outbox != nil {
			workers = append(workers, Worker{Name: "jobs-notification-email", Run: func(ctx context.Context) { outbox.Run(ctx, h.active) }})
		}
	}
	if h.cfg.IngestEnabled {
		workers = append(workers, Worker{Name: "jobs-ingest-leader", Run: func(ctx context.Context) {
			runAsLeader(ctx, h.db.Pool(), ingestLeaderLockKey, leaderRetryInterval, h.runIngestLoops)
		}})
	}
	return workers
}

func (h *Hub) runIngestLoops(ctx context.Context) {
	var wg sync.WaitGroup
	for _, loop := range []struct {
		name string
		run  func(context.Context)
	}{
		{"jobs-ingest", func(ctx context.Context) { ingest.RunWorker(ctx, h.db, h.active) }},
		{"jobs-embedding", func(ctx context.Context) { jobs.StartEmbeddingWorker(ctx, h.jobsRepo, h.embedding, h.active) }},
		{"jobs-fit-ingest", func(ctx context.Context) { jobs.StartIngestScoringWorker(ctx, h.jobs, h.active) }},
		{"jobs-autopilot", func(ctx context.Context) {
			jobs.StartAutopilotWorker(ctx, h.jobs, h.moduleActive(jobcontract.FlagJobsAiApply))
		}},
	} {
		loop := loop
		safe.GoWG(ctx, &wg, "jobhub.ingest."+loop.name, func(ctx context.Context) {
			runLoopRecovering(ctx, loop.name, loop.run, time.Minute)
		})
	}
	wg.Wait()
}

func runLoopRecovering(ctx context.Context, name string, loop func(context.Context), pause time.Duration) {
	for {
		panicked := func() (panicked bool) {
			defer func() {
				if rec := recover(); rec != nil {
					panicked = true
					slog.Error("jobs: background loop panicked; restarting", "loop", name, "panic", rec, "stack", string(debug.Stack()))
				}
			}()
			loop(ctx)
			return false
		}()
		if !panicked || ctx.Err() != nil {
			return
		}
		if err := safe.SleepContext(ctx, pause); err != nil {
			return
		}
	}
}
