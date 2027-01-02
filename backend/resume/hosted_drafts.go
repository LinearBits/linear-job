package resume

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/aispend"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"

	"github.com/LinearBits/linear-job/internal/jobai"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

var (
	errHostedDraftUnavailable = errors.New("hosted résumé drafts unavailable")
	errHostedDraftPending     = errors.New("a draft for this résumé and posting is already being prepared")
	errHostedDraftSubject     = errors.New("hosted draft résumé not found")
)

type hostedDraftLimitError struct{ allowance jobcontract.Allowance }

func (hostedDraftLimitError) Error() string { return "Monthly hosted draft limit reached." }

func (h *Handler) SetHostedDraftPilot(guard *aispend.AccountGuard) { h.hostedDraftGuard = guard }

func (h *Handler) hostedDraftClient(ctx context.Context, p *jobcontract.Profile) *resumeopenai.Client {
	if h.hostedDraftGuard == nil || h.hostedDraftGuard.CeilingCents() <= 0 || h.engine == nil || h.ai == nil || !h.ai.Enabled() || p == nil || p.IsAnonymous {
		return nil
	}
	if !p.HasStaffEntitlements() && jobcontract.EffectivePlanIDAt(p.PlanID, p.SubscriptionStatus, p.CurrentPeriodEnd, time.Now()) != "pro" {
		return nil
	}
	if auth, ok := h.auth.(interface{ IsImpersonating(context.Context) bool }); ok && auth.IsImpersonating(ctx) {
		return nil
	}
	client := h.ai.WithAccountSpendReservation(func(ctx context.Context, model string, input, output int) (func(context.Context, int, int, bool) error, error) {
		return h.hostedDraftGuard.ReserveSpend(ctx, p.ID, model, input, output)
	})
	return client.SetSpendSource("jobs-hosted-resume-draft")
}

func (h *Handler) HostedDraftEligible(ctx context.Context, p *jobcontract.Profile) bool {
	if h.hostedDraftClient(ctx, p) == nil {
		return false
	}
	code, _ := h.requireResumesAccess(ctx, p)
	return code == 0
}

func (h *Handler) HostedDraftUsage(ctx context.Context, p *jobcontract.Profile) *jobcontract.Allowance {
	if !h.HostedDraftEligible(ctx, p) {
		return nil
	}
	allowance, err := h.hostedDraftAllowance(ctx, p)
	if err != nil {
		return nil
	}
	return allowance
}

func hostedDraftOptions(p *jobcontract.Profile) jobcontract.ResolveOptions {
	return jobcontract.ResolveOptions{
		ProfileID:          p.ID,
		PlanID:             p.PlanID,
		SubscriptionStatus: p.SubscriptionStatus,
		CurrentPeriodEnd:   p.CurrentPeriodEnd,
		IsAdmin:            p.HasStaffEntitlements(),
	}
}

func (h *Handler) hostedDraftAllowance(ctx context.Context, p *jobcontract.Profile) (*jobcontract.Allowance, error) {
	allowance, known, err := h.engine.AllowanceFor(ctx, hostedDraftOptions(p), jobcontract.MeterHostedResumeDrafts, time.Now())
	if err != nil {
		return nil, err
	}
	if !known {
		return nil, errHostedDraftUnavailable
	}
	if allowance.Unlimited {
		if p != nil && p.HasStaffEntitlements() {
			return &allowance, nil
		}
		return nil, errHostedDraftUnavailable
	}
	if allowance.Limit <= 0 {
		return nil, errHostedDraftUnavailable
	}
	return &allowance, nil
}

func (h *Handler) spendHostedDraft(ctx context.Context, p *jobcontract.Profile) (func(), error) {
	if p != nil && p.HasStaffEntitlements() {
		return func() {}, nil
	}
	id, err := database.NewSessionToken()
	if err != nil {
		return nil, err
	}
	now := time.Now()
	allowance, allowed, known, err := h.engine.SpendAllowance(ctx, hostedDraftOptions(p),
		jobcontract.MeterHostedResumeDrafts, 1, "hosted_resume_draft", id, now)
	if err != nil {
		return nil, err
	}
	if !known || allowance.Unlimited || allowance.Limit <= 0 || allowance.Replayed {
		return nil, errHostedDraftUnavailable
	}
	if !allowed {
		return nil, hostedDraftLimitError{allowance: allowance}
	}
	return func() {
		period, _ := jobcontract.AllowancePeriodRef(allowance.Period, now)
		current, _ := jobcontract.AllowancePeriodRef(allowance.Period, time.Now())
		if current != period {
			return
		}
		refundCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if _, err := h.engine.Refund(refundCtx, p.ID, jobcontract.MeterHostedResumeDrafts, 1, "hosted_resume_draft_refund", id+"@"+period); err != nil {
			slog.WarnContext(refundCtx, "resume: failed to refund unused hosted draft", "error", err)
		}
	}, nil
}

func (h *Handler) WriteHostedDraftError(w http.ResponseWriter, r *http.Request, err error) {
	var limit hostedDraftLimitError
	switch {
	case errors.As(err, &limit):
		body := h.engine.LimitReachedBody(limit.allowance, "")
		body["error"] = limit.Error()
		httputil.WriteJSON(w, http.StatusPaymentRequired, body)
	case errors.Is(err, errHostedDraftPending):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "A draft for this posting is already in progress. Try again when it finishes.")
	case errors.Is(err, errHostedDraftSubject):
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "Résumé not found or hosted drafts are unavailable.")
	case errors.Is(err, errHostedDraftUnavailable), errors.Is(err, jobcontract.ErrAllowanceUnavailable), errors.Is(err, resumeopenai.ErrCreditExhausted):
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "Hosted drafts are temporarily unavailable.")
	default:
		status, msg := resumeopenai.ErrorResponse(err, "hosted draft failed")
		httputil.LogAndWriteErrForRequest(w, r, err, status, msg)
	}
}

func (h *Handler) runHostedDraft(ctx context.Context, p *jobcontract.Profile, resumeID string, ai *resumeopenai.Client, operation, key string,
	call func(context.Context) (json.RawMessage, error), finish func(json.RawMessage) error,
) (bool, error) {
	// Keep the entire provider operation and all retries within the lease.
	ctx, cancel := context.WithTimeout(ctx, 75*time.Second)
	defer cancel()
	if _, err := h.hostedDraftAllowance(ctx, p); err != nil {
		return false, err
	}
	release, err := h.lockHostedDraft(ctx, resumeID, key)
	if err != nil {
		return false, err
	}
	defer release()
	var refund func()
	cached, err := h.runCachedResumeAI(ctx, p.ID, resumeID, ai, operation, key, false,
		func() (json.RawMessage, error) {
			var err error
			refund, err = h.spendHostedDraft(ctx, p)
			if err != nil {
				return nil, err
			}
			return call(ctx)
		}, finish)
	if err != nil && refund != nil {
		refund()
	}
	return cached, err
}

type HostedCoverLetterInput struct {
	ResumeID, Title, Company, Description, Tone, Notes string
}

// GenerateHostedCoverLetterFields delegates to GenerateHostedCoverLetter using
// primitive arguments so sibling features can depend on an interface without
// importing resume.
func (h *Handler) GenerateHostedCoverLetterFields(ctx context.Context, p *jobcontract.Profile, resumeID, title, company, description, tone, notes string) (string, *jobcontract.Allowance, error) {
	return h.GenerateHostedCoverLetter(ctx, p, HostedCoverLetterInput{
		ResumeID:    resumeID,
		Title:       title,
		Company:     company,
		Description: description,
		Tone:        tone,
		Notes:       notes,
	})
}

func (h *Handler) GenerateHostedCoverLetter(ctx context.Context, p *jobcontract.Profile, in HostedCoverLetterInput) (string, *jobcontract.Allowance, error) {
	ai := h.hostedDraftClient(ctx, p)
	if ai == nil {
		return "", nil, errHostedDraftSubject
	}
	if code, _ := h.requireResumesAccess(ctx, p); code != 0 {
		return "", nil, errHostedDraftSubject
	}
	resume, err := h.repo.GetResumeForOwner(ctx, in.ResumeID, p.ID)
	if err != nil {
		return "", nil, err
	}
	if resume == nil || resume.OwnerProfileID != p.ID || strings.TrimSpace(in.Description) == "" {
		return "", nil, errHostedDraftSubject
	}
	var mapping Mapping
	if err := json.Unmarshal(resume.Mapping, &mapping); err != nil {
		return "", nil, err
	}
	in.Title = clampRunes(strings.TrimSpace(in.Title), maxBulletContextChars)
	in.Company = clampRunes(strings.TrimSpace(in.Company), maxBulletContextChars)
	in.Description = clampRunes(strings.TrimSpace(in.Description), maxCustomizeJobDescriptionRunes)
	in.Notes = clampRunes(strings.TrimSpace(in.Notes), 1500)
	query := strings.Join([]string{in.Title, in.Company, in.Description}, " ")
	chunks, _ := SelectRelevantChunks(resume.Mapping, h.loadEmbeddedChunks(ctx, resume), query, "", "", 0, true)
	contextJSON := BuildChunkPatchContext(mapping, chunks)
	key := resumeAICacheKey(resumeAICacheRequest{
		Operation: aiCacheOpCoverLetter, Scope: "hosted_job_cover_letter", Provider: ai.Provider(), Model: ai.Model(),
		Focus: in.Tone, TargetRole: in.Title, TemplateHint: in.Company, Instruction: in.Notes,
		JobDescription: in.Description, Chunks: chunks, Payload: contextJSON,
	})
	var letter string
	_, err = h.runHostedDraft(ctx, p, resume.ID, ai, aiCacheOpCoverLetter, key, func(ctx context.Context) (json.RawMessage, error) {
		text, err := jobai.GenerateCoverLetterWithNotes(ctx, ai, contextJSON, in.Title, in.Company, in.Description, in.Tone, in.Notes)
		if err != nil {
			return nil, err
		}
		return json.Marshal(text)
	}, func(raw json.RawMessage) error {
		if err := json.Unmarshal(raw, &letter); err != nil {
			return err
		}
		letter = strings.TrimSpace(letter)
		if letter == "" || len([]rune(letter)) > 20000 {
			return errors.New("hosted draft returned invalid cover letter text")
		}
		return nil
	})
	if err != nil {
		return "", nil, err
	}
	allowance, _ := h.hostedDraftAllowance(ctx, p)
	return letter, allowance, nil
}

type hostedDraftLeaseStore interface {
	claimHostedDraftLease(ctx context.Context, resumeID, key, leaseID string) (bool, error)
	releaseHostedDraftLease(ctx context.Context, resumeID, key, leaseID string) error
}

func (h *Handler) lockHostedDraft(ctx context.Context, resumeID, key string) (func(), error) {
	store, ok := h.repo.(hostedDraftLeaseStore)
	if !ok {
		return nil, errHostedDraftUnavailable
	}
	lease, err := database.NewSessionToken()
	if err != nil {
		return nil, err
	}
	claimed, err := store.claimHostedDraftLease(ctx, resumeID, key, lease)
	if err != nil {
		return nil, err
	}
	if !claimed {
		return nil, errHostedDraftPending
	}
	return func() {
		leaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancel()
		if err := store.releaseHostedDraftLease(leaseCtx, resumeID, key, lease); err != nil {
			slog.WarnContext(leaseCtx, "resume: hosted draft lease release failed", "error", err)
		}
	}, nil
}
