package jobs

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	"github.com/LinearBits/linear-job/access"
)

// Free members add or apply to a set number of jobs a day and Pro members to
// any number: the tracked_jobs allowance in the host's billing catalog. Every
// path on which a member adds a job or marks one applied spends from it here,
// so the web app, Job Companion and MCP share one count.
//
// A job counts once a day: adding it covers applying to it that day. Deleting a
// job does not return its place, but undoing an automatic capture does. AI Apply
// submissions and stages read from an employer's mail are not counted.

const dailyJobReason = "tracked_job"

// dailyJobLimitError refuses a job past the member's allowance.
type dailyJobLimitError struct {
	body map[string]any
	msg  string
}

func (e *dailyJobLimitError) Error() string { return e.msg }

func newDailyJobLimitError(e jobcontract.EntitlementEngine, a jobcontract.Allowance) *dailyJobLimitError {
	body := e.LimitReachedBody(a, "")
	msg := "Your plan does not include adding jobs."
	if a.Limit > 0 {
		noun := "jobs"
		if a.Limit == 1 {
			noun = "job"
		}
		msg = fmt.Sprintf("You have added or applied to %d %s%s, the most your plan allows.", a.Limit, noun, allowancePeriodSuffix(a.Period))
	}
	if plan, _ := body["min_plan"].(string); plan != "" {
		msg += " Upgrade to Pro to add more."
	}
	body["error"] = msg
	return &dailyJobLimitError{body: body, msg: msg}
}

func allowancePeriodSuffix(period string) string {
	switch period {
	case "day":
		return " today"
	case "week":
		return " this week"
	case "month":
		return " this month"
	default:
		return ""
	}
}

// writeDailyJobLimit answers 402 when err is the daily limit, and reports
// whether it did.
func writeDailyJobLimit(w http.ResponseWriter, err error) bool {
	var limit *dailyJobLimitError
	if !errors.As(err, &limit) {
		return false
	}
	httputil.WriteJSON(w, http.StatusPaymentRequired, limit.body)
	return true
}

func applicationJobRef(applicationID string) string { return "application:" + applicationID }

// takeDailyJob counts one job under ref; the same ref is free for the rest of
// the period. undo gives the job back when nothing was added after all. An
// allowance that cannot be read never blocks saving a job.
func (h *Handler) takeDailyJob(ctx context.Context, p *jobcontract.Profile, ref string) (undo func(), err error) {
	undo = func() {}
	if h.engine == nil || p == nil {
		return undo, nil
	}
	now := time.Now()
	a, allowed, known, err := h.engine.SpendAllowance(ctx, access.Options(p), jobcontract.MeterTrackedJobs, 1, dailyJobReason, ref, now)
	switch {
	case err != nil:
		slog.WarnContext(ctx, "jobs: daily job allowance unavailable", "profile", p.ID, "error", err)
		return undo, nil
	case !known || a.Unlimited:
		return undo, nil
	case !allowed:
		return undo, newDailyJobLimitError(h.engine, a)
	case a.Replayed:
		return undo, nil
	}
	return func() { h.refundDailyJob(ctx, p.ID, ref, a.Period, now) }, nil
}

// refundDailyJob reverses the spend of ref under the ledger ref it was made
// with, so the returned job never outlives its period.
func (h *Handler) refundDailyJob(ctx context.Context, profileID, ref, period string, at time.Time) {
	periodRef, _ := jobcontract.AllowancePeriodRef(period, at)
	if current, _ := jobcontract.AllowancePeriodRef(period, time.Now()); current != periodRef {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if _, err := h.engine.Refund(ctx, profileID, jobcontract.MeterTrackedJobs, 1, dailyJobReason+"_refund", ref+"@"+periodRef); err != nil {
		slog.WarnContext(ctx, "jobs: daily job refund failed", "profile", profileID, "error", err)
	}
}

// returnDailyJob gives back the place an undone capture took. Spending the ref
// again charges nothing when the capture was counted and is reversed with it
// when it was not, so the refund never exceeds what was spent.
func (h *Handler) returnDailyJob(ctx context.Context, profileID, applicationID string) {
	if h.engine == nil {
		return
	}
	p, err := h.profileByID(ctx, profileID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: daily job return failed", "profile", profileID, "error", err)
		return
	}
	now := time.Now()
	ref := applicationJobRef(applicationID)
	a, allowed, known, err := h.engine.SpendAllowance(ctx, access.Options(p), jobcontract.MeterTrackedJobs, 1, dailyJobReason, ref, now)
	if err != nil || !known || a.Unlimited || !allowed {
		return
	}
	h.refundDailyJob(ctx, profileID, ref, a.Period, now)
}

// reserveCapture counts a Job Companion capture that becomes a new application.
func (h *Handler) reserveCapture(profileID string) func(context.Context, string) (func(), error) {
	if h.engine == nil {
		return nil
	}
	return func(ctx context.Context, applicationID string) (func(), error) {
		p, err := h.profileByID(ctx, profileID)
		if err != nil {
			slog.WarnContext(ctx, "jobs: daily job allowance unavailable", "profile", profileID, "error", err)
			return func() {}, nil
		}
		return h.takeDailyJob(ctx, p, applicationJobRef(applicationID))
	}
}

// startsApplying reports whether a stage change is the member applying.
func startsApplying(from, to string) bool {
	switch from {
	case "saved", "in_progress", "tentative":
	default:
		return false
	}
	return to == "applied" || to == "interviewing" || to == "offer"
}

// takeDailyApply counts applying to a job already in the pipeline. One added in
// this period was counted then.
func (h *Handler) takeDailyApply(ctx context.Context, p *jobcontract.Profile, app *Application) error {
	_, err := h.takeDailyApplyWithUndo(ctx, p, app)
	return err
}

func (h *Handler) takeDailyApplyWithUndo(ctx context.Context, p *jobcontract.Profile, app *Application) (func(), error) {
	noop := func() {}
	if h.engine == nil || p == nil || app == nil {
		return noop, nil
	}
	now := time.Now()
	a, known, err := h.engine.AllowanceFor(ctx, access.Options(p), jobcontract.MeterTrackedJobs, now)
	if err != nil {
		slog.WarnContext(ctx, "jobs: daily job allowance unavailable", "profile", p.ID, "error", err)
		return noop, nil
	}
	if !known || a.Unlimited {
		return noop, nil
	}
	added, _ := jobcontract.AllowancePeriodRef(a.Period, app.CreatedAt)
	if current, _ := jobcontract.AllowancePeriodRef(a.Period, now); added == current {
		return noop, nil
	}
	return h.takeDailyJob(ctx, p, applicationJobRef(app.ID))
}

func (h *Handler) takeDailyApplyFor(ctx context.Context, profileID string, app *Application) error {
	_, err := h.takeDailyApplyForWithUndo(ctx, profileID, app)
	return err
}

func (h *Handler) takeDailyApplyForWithUndo(ctx context.Context, profileID string, app *Application) (func(), error) {
	noop := func() {}
	if h.engine == nil {
		return noop, nil
	}
	p, err := h.profileByID(ctx, profileID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: daily job allowance unavailable", "profile", profileID, "error", err)
		return noop, nil
	}
	return h.takeDailyApplyWithUndo(ctx, p, app)
}

// jobTrackedStore reports whether the member already tracks a catalog job.
// Handler fakes may leave it out.
type jobTrackedStore interface {
	TracksJob(ctx context.Context, profileID, jobID string) (bool, error)
}

// addCatalogJob runs create, which adds jobID to the member's pipeline or
// returns the application they already have, within the daily limit. A job
// already in the pipeline costs nothing.
func (h *Handler) addCatalogJob(ctx context.Context, p *jobcontract.Profile, jobID string, create func() (*Application, bool, error)) (*Application, bool, error) {
	undo := func() {}
	if h.engine != nil {
		tracked := false
		if store := h.storesView().jobTrackedStore; store != nil {
			var err error
			if tracked, err = store.TracksJob(ctx, p.ID, jobID); err != nil {
				return nil, false, err
			}
		}
		if !tracked {
			var err error
			if undo, err = h.takeDailyJob(ctx, p, "job-add:"+uuid.NewString()); err != nil {
				return nil, false, err
			}
		}
	}
	app, created, err := create()
	if !created {
		undo()
	}
	return app, created, err
}

// saveCatalogJob saves a catalog job to the pipeline within the daily limit.
func (h *Handler) saveCatalogJob(ctx context.Context, p *jobcontract.Profile, jobID, title, company string) (*Application, bool, error) {
	return h.addCatalogJob(ctx, p, jobID, func() (*Application, bool, error) {
		return h.repo.CreateApplication(ctx, p.ID, jobID, "saved", title, company)
	})
}

// untrackedJobReason says why AI Apply could not add a picked job, as a clause.
func untrackedJobReason(err error) string {
	var limit *dailyJobLimitError
	if errors.As(err, &limit) {
		return "your plan's daily job limit is reached; upgrade to Pro to add more"
	}
	return "could not track this job"
}

// ApplyLimit counts a first-party application to a catalog job. It returns the
// 402 body when the member's allowance is spent, else nil. A retry of the same
// job is free for the rest of the period.
func (h *Handler) ApplyLimit(ctx context.Context, p *jobcontract.Profile, jobID string) (map[string]any, error) {
	refusal, _, err := h.ApplyLimitWithUndo(ctx, p, jobID)
	return refusal, err
}

// ApplyLimitWithUndo counts a first-party application to a catalog job and
// returns an undo closure so callers can refund the slot if the apply fails.
func (h *Handler) ApplyLimitWithUndo(ctx context.Context, p *jobcontract.Profile, jobID string) (map[string]any, func(), error) {
	noop := func() {}
	if h.engine == nil {
		return nil, noop, nil
	}
	var app *Application
	if store := h.storesView().applicationForJobReader; store != nil {
		var err error
		if app, err = store.ApplicationForJob(ctx, p.ID, jobID); err != nil {
			return nil, noop, err
		}
	}
	var (
		undo = noop
		err  error
	)
	switch {
	case app == nil:
		undo, err = h.takeDailyJob(ctx, p, "job:"+jobID)
	case startsApplying(app.Status, "applied"):
		undo, err = h.takeDailyApplyWithUndo(ctx, p, app)
	}
	var limit *dailyJobLimitError
	if errors.As(err, &limit) {
		return limit.body, noop, nil
	}
	if err != nil {
		return nil, noop, err
	}
	return nil, undo, nil
}
