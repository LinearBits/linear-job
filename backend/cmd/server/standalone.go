package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"strings"

	"github.com/LinearBits/linear-bits/shared/aispend"
	sharedconfig "github.com/LinearBits/linear-bits/shared/config"
	"github.com/LinearBits/linear-bits/shared/flagsync"
	hiringhttpport "github.com/LinearBits/linear-bits/shared/hiringcontract/httpport"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	"github.com/LinearBits/linear-bits/shared/serviceauth"

	jobhub "github.com/LinearBits/linear-job"
	"github.com/LinearBits/linear-job/internal/config"
)

type standaloneWiring struct {
	client     *httpport.Client
	flags      *flagsync.Gate
	erpHiring  jobcontract.ERPHiring
	verifier   *serviceauth.Verifier
	managedMCP bool
}

func (w standaloneWiring) hostManagedMCP() bool {
	return w.managedMCP
}

func hostedDraftDailyCeilingCents() int64 {
	if _, ok := os.LookupEnv("ACCOUNT_AI_DAILY_CEILING_CENTS"); !ok &&
		strings.TrimSpace(os.Getenv("AI_HOSTED_DRAFT_DAILY_CEILING_CENTS")) != "" {
		return aispend.AccountDailyCeilingFromEnv("AI_HOSTED_DRAFT_DAILY_CEILING_CENTS", 50)
	}
	return aispend.AccountDailyCeilingFromEnv("ACCOUNT_AI_DAILY_CEILING_CENTS", 50)
}

func defaultStandaloneFlags() map[string]bool {
	return map[string]bool{
		string(jobcontract.FlagJobs):           true,
		string(jobcontract.FlagJobsCustomers):  true,
		string(jobcontract.FlagJobsResumes):    true,
		string(jobcontract.FlagJobsAiApply):    true,
		string(jobcontract.FlagJobsInbox):      true,
		string(jobcontract.FlagJobsInterviews): true,
		string(jobcontract.FlagJobsMarket):     true,
		string(jobcontract.FlagJobsWritingKit): true,
		string(jobcontract.FlagJobsHiring):     true,
		string(jobcontract.FlagJobsExtension):  true,
		string(jobcontract.FlagJobsConnectors): true,
		string(jobcontract.FlagTech):           true,
	}
}

func configureStandaloneDeps(
	deps *jobcontract.Deps,
	cfg config.StandaloneConfig,
	client *httpport.Client,
	signer *serviceauth.Signer,
) standaloneWiring {
	wiring := standaloneWiring{
		client:     client,
		managedMCP: sharedconfig.Enabled("HOST_MANAGED_MCP"),
	}
	if deps == nil {
		return wiring
	}
	if client != nil {
		deps.AdminAudit = func(ctx context.Context, actor *jobcontract.Profile, r *http.Request, action, recordID, summary string) {
			if err := client.RecordAdminAudit(ctx, actor, r, action, recordID, summary); err != nil {
				slog.WarnContext(ctx, "jobs standalone: admin audit dispatch failed", "action", action, "error", err)
			}
		}
		ceiling := hostedDraftDailyCeilingCents()
		deps.HostedDraftSpendGuard = aispend.NewAccountGuard(aispend.AccountGuardOptions{
			Ledger:       client,
			CeilingCents: ceiling,
		})
		if cfg.CoreAPIURL != "" && signer != nil {
			aud := strings.TrimSpace(cfg.ServiceAuthAudience)
			if aud == "" {
				aud = strings.TrimSpace(sharedconfig.String("CORE_SERVICE_AUDIENCE"))
			}
			if aud == "" {
				aud = "linear-core"
			}
			gate, err := flagsync.New(flagsync.Config{
				BaseURL:  cfg.CoreAPIURL,
				Signer:   signer,
				Scope:    "jobs",
				Audience: aud,
				Defaults: defaultStandaloneFlags(),
			})
			if err != nil {
				slog.Warn("jobs standalone: flagsync setup failed; falling back to defaults", "error", err)
			} else {
				wiring.flags = gate
			}
		}
	}

	erpURL := strings.TrimSpace(sharedconfig.String("ERP_API_URL"))
	if erpURL != "" && signer != nil {
		erpAud := strings.TrimSpace(sharedconfig.String("ERP_SERVICE_AUDIENCE"))
		if erpAud == "" {
			erpAud = "linear-erp"
		}
		hiringClient, err := hiringhttpport.NewClient(hiringhttpport.Config{
			BaseURL:  erpURL,
			Signer:   signer,
			Audience: erpAud,
		})
		if err != nil {
			slog.Warn("jobs standalone: ERP hiring HTTP client setup failed", "error", err)
		} else {
			wiring.erpHiring = erpHiringHTTPAdapter{client: hiringClient}
		}
	}

	secret := strings.TrimSpace(sharedconfig.String("JOBS_INTERNAL_SERVICE_SECRET"))
	if secret == "" {
		secret = strings.TrimSpace(cfg.InternalServiceJWTSecret)
	}
	if secret != "" {
		aud := strings.TrimSpace(sharedconfig.String("JOBS_SERVICE_AUDIENCE"))
		if aud == "" {
			aud = "linear-jobs"
		}
		issuers := []string{"linear-core", "linear-erp", "linear-learn"}
		verifier, err := serviceauth.NewVerifier(secret, aud, issuers)
		if err != nil {
			slog.Warn("jobs standalone: internal verifier setup failed", "error", err)
		} else {
			wiring.verifier = verifier
		}
	}
	return wiring
}

func wireStandaloneHub(hub *jobhub.Hub, wiring standaloneWiring) {
	if hub == nil {
		return
	}
	if wiring.flags != nil {
		hub.SetFeatureGate(jobsFlagSyncGate{gate: wiring.flags})
	} else {
		fallback := make(jobcontract.StaticGate, len(defaultStandaloneFlags()))
		for k, v := range defaultStandaloneFlags() {
			fallback[jobcontract.FeatureFlagKey(k)] = v
		}
		hub.SetFeatureGate(fallback)
	}
	if wiring.erpHiring != nil {
		hub.SetERPHiring(wiring.erpHiring)
	}
}

type jobsFlagSyncGate struct {
	gate *flagsync.Gate
}

func (g jobsFlagSyncGate) Enabled(ctx context.Context, key jobcontract.FeatureFlagKey) bool {
	if g.gate == nil {
		return true
	}
	return g.gate.Enabled(ctx, string(key))
}

type erpHiringHTTPAdapter struct {
	client *hiringhttpport.Client
}

func (a erpHiringHTTPAdapter) Available(ctx context.Context) bool {
	return a.client != nil && a.client.Available(ctx)
}

func (a erpHiringHTTPAdapter) AdministeredCompanies(ctx context.Context, verifiedEmail string) ([]jobcontract.ERPCompanyChoice, error) {
	rows, err := a.client.AdministeredCompanies(ctx, verifiedEmail)
	if err != nil {
		return nil, err
	}
	out := make([]jobcontract.ERPCompanyChoice, 0, len(rows))
	for _, c := range rows {
		out = append(out, jobcontract.ERPCompanyChoice{
			TenantID:           c.TenantID,
			TenantName:         c.TenantName,
			CompanyID:          c.CompanyID,
			CompanyName:        c.CompanyName,
			Role:               c.Role,
			RecruitmentEnabled: c.RecruitmentEnabled,
		})
	}
	return out, nil
}

func (a erpHiringHTTPAdapter) UpsertPosting(ctx context.Context, p jobcontract.ERPPostingMirror) error {
	return a.client.UpsertPosting(ctx, p)
}

func (a erpHiringHTTPAdapter) UpsertApplication(ctx context.Context, app jobcontract.ERPApplicationMirror) (jobcontract.ERPApplicationState, error) {
	return a.client.UpsertApplication(ctx, app)
}

func (a erpHiringHTTPAdapter) HiredApplications(ctx context.Context, tenantID string, submissionIDs []string) ([]string, error) {
	return a.client.HiredApplications(ctx, tenantID, submissionIDs)
}

func (a erpHiringHTTPAdapter) ApplicationForEvent(ctx context.Context, tenantID, entityID string) (string, bool, error) {
	return a.client.ApplicationForEvent(ctx, tenantID, entityID)
}
