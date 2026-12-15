package jobs

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	defaultReapplyCooldownDays = 90
	maxReapplyCooldownDays     = 365
)

// ReapplyConflict warns when an employer cooldown window is active from a prior submission.
type ReapplyConflict struct {
	TargetID           string    `json:"targetId"`
	Company            string    `json:"company"`
	Title              string    `json:"title"`
	PriorApplicationID string    `json:"priorApplicationId"`
	PriorTitle         string    `json:"priorTitle"`
	PriorStatus        string    `json:"priorStatus"`
	PriorAppliedAt     time.Time `json:"priorAppliedAt"`
	CooldownEndsAt     time.Time `json:"cooldownEndsAt"`
	DaysRemaining      int       `json:"daysRemaining"`
	MatchKind          string    `json:"matchKind"` // "exact_job" | "company_role" | "canonical_url"
}

type priorSubmittedRow struct {
	ID           string
	JobID        string
	CanonicalURL string
	Company      string
	Title        string
	Status       string
	AppliedAt    time.Time
}

type reapplyHistoryStore interface {
	ListRecentSubmittedApplications(ctx context.Context, profileID string, since time.Time) ([]priorSubmittedRow, error)
}

func (r *Repository) ListRecentSubmittedApplications(ctx context.Context, profileID string, since time.Time) ([]priorSubmittedRow, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(a.job_id::text, ''),
  coalesce(nullif(a.canonical_url, ''), nullif(j.canonical_apply_url, ''), ''),
  coalesce(nullif(trim(a.job_company), ''), nullif(trim(c.name), ''), ''),
  coalesce(nullif(trim(a.job_title), ''), nullif(trim(j.title), ''), ''),
  a.status,
  coalesce(a.applied_at, a.created_at) as eff_at
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.profile_id = $1
  and a.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response')
  and coalesce(a.applied_at, a.created_at) >= $2
order by eff_at desc
limit 1000`, pid, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]priorSubmittedRow, 0, 32)
	for rows.Next() {
		var row priorSubmittedRow
		var jobID pgtype.Text
		if err := rows.Scan(&row.ID, &jobID, &row.CanonicalURL, &row.Company, &row.Title, &row.Status, &row.AppliedAt); err != nil {
			return nil, err
		}
		row.JobID = jobID.String
		out = append(out, row)
	}
	return out, rows.Err()
}

type reapplyTarget struct {
	TargetID     string
	ExcludeAppID string
	JobID        string
	CanonicalURL string
	Company      string
	Title        string
}

func detectReapplyConflict(target reapplyTarget, priors []priorSubmittedRow, cooldownDays int, now time.Time) *ReapplyConflict {
	if cooldownDays <= 0 || len(priors) == 0 {
		return nil
	}
	tEmp := normalizeEmployerKey(target.Company)
	tURL := reapplyURLKey(target.CanonicalURL)
	cutoff := now.Add(-time.Duration(cooldownDays) * 24 * time.Hour)

	for _, prior := range priors {
		if target.ExcludeAppID != "" && strings.EqualFold(prior.ID, target.ExcludeAppID) {
			continue
		}
		if !prior.AppliedAt.After(cutoff) {
			continue
		}
		matchKind := ""
		switch {
		case target.JobID != "" && prior.JobID != "" && strings.EqualFold(target.JobID, prior.JobID):
			matchKind = "exact_job"
		case tURL != "" && tURL == reapplyURLKey(prior.CanonicalURL):
			matchKind = "canonical_url"
		case tEmp != "" && tEmp == normalizeEmployerKey(prior.Company) && roleTitlesOverlap(target.Title, prior.Title):
			matchKind = "company_role"
		}
		if matchKind == "" {
			continue
		}
		endsAt := prior.AppliedAt.Add(time.Duration(cooldownDays) * 24 * time.Hour)
		daysLeft := int(math.Ceil(endsAt.Sub(now).Hours() / 24))
		if daysLeft < 1 {
			daysLeft = 1
		}
		return &ReapplyConflict{
			TargetID:           target.TargetID,
			Company:            target.Company,
			Title:              target.Title,
			PriorApplicationID: prior.ID,
			PriorTitle:         prior.Title,
			PriorStatus:        prior.Status,
			PriorAppliedAt:     prior.AppliedAt,
			CooldownEndsAt:     endsAt,
			DaysRemaining:      daysLeft,
			MatchKind:          matchKind,
		}
	}
	return nil
}

// reapplyURLKey compares postings by their canonical URL, so tracking
// parameters, fragments, letter case and a trailing slash do not hide a repeat.
func reapplyURLKey(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if canonical, err := canonicalizeExtensionURL(raw); err == nil && canonical != "" {
		raw = canonical
	}
	return strings.TrimSuffix(strings.ToLower(raw), "/")
}

func (h *Handler) checkApplicationReapplyConflict(ctx context.Context, profileID string, app *Application, cooldownDays int) (*ReapplyConflict, error) {
	if app == nil || cooldownDays <= 0 {
		return nil, nil
	}
	store, ok := h.repo.(reapplyHistoryStore)
	if !ok {
		return nil, nil
	}
	now := time.Now().UTC()
	priors, err := store.ListRecentSubmittedApplications(ctx, profileID, now.Add(-time.Duration(cooldownDays)*24*time.Hour))
	if err != nil || len(priors) == 0 {
		return nil, err
	}
	return detectReapplyConflict(applicationReapplyTarget(app), priors, cooldownDays, now), nil
}

// applicationReapplyTarget is what a tracked application is compared on: its
// own captured company, title and link, filled from the catalog job.
func applicationReapplyTarget(app *Application) reapplyTarget {
	company, title, canonURL := app.JobCompany, app.JobTitle, app.CanonicalURL
	if app.Job != nil {
		company = firstNonBlank(company, app.Job.CompanyName)
		title = firstNonBlank(title, app.Job.Title)
		canonURL = firstNonBlank(canonURL, app.Job.ApplyURL)
	}
	return reapplyTarget{
		TargetID:     app.ID,
		ExcludeAppID: app.ID,
		JobID:        app.JobID,
		CanonicalURL: canonURL,
		Company:      company,
		Title:        title,
	}
}

// maxReapplyCheckIDs bounds the jobs and applications one request checks; each
// one is a lookup.
const maxReapplyCheckIDs = 50

func tooManyReapplyIDs(w http.ResponseWriter, ids ...[]string) bool {
	total := 0
	for _, list := range ids {
		total += len(list)
	}
	if total <= maxReapplyCheckIDs {
		return false
	}
	httputil.WriteErr(w, http.StatusBadRequest, fmt.Sprintf("check at most %d jobs and applications at a time", maxReapplyCheckIDs))
	return true
}

func (h *Handler) handleCheckReapplyConflicts(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		JobIDs         []string `json:"jobIds"`
		ApplicationIDs []string `json:"applicationIds"`
		Company        string   `json:"company"`
		Title          string   `json:"title"`
		URL            string   `json:"url"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.JobIDs = uniqueAIApplyIDs(body.JobIDs)
	body.ApplicationIDs = uniqueAIApplyIDs(body.ApplicationIDs)
	if tooManyReapplyIDs(w, body.JobIDs, body.ApplicationIDs) {
		return
	}
	cooldownDays := defaultReapplyCooldownDays
	if aiStore, ok := h.repo.(aiApplyStore); ok {
		if settings, err := aiStore.GetAIApplySettings(ctx, p.ID); err == nil {
			cooldownDays = settings.ReapplyCooldownDays
		}
	}
	if cooldownDays <= 0 {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"cooldownDays": 0,
			"conflicts":    []ReapplyConflict{},
		})
		return
	}
	histStore, ok := h.repo.(reapplyHistoryStore)
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"cooldownDays": cooldownDays,
			"conflicts":    []ReapplyConflict{},
		})
		return
	}
	now := time.Now().UTC()
	priors, err := histStore.ListRecentSubmittedApplications(ctx, p.ID, now.Add(-time.Duration(cooldownDays)*24*time.Hour))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "cooldown check failed")
		return
	}

	conflicts := make([]ReapplyConflict, 0)
	for _, jobID := range body.JobIDs {
		if _, err := database.ParseUUID(jobID); err != nil {
			continue
		}
		job, err := h.repo.GetJob(ctx, jobID)
		if err != nil || job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != p.ID) {
			continue
		}
		if visible, verr := h.jobVisibleTo(ctx, jobID, p.ID); verr != nil || !visible {
			continue
		}
		if c := detectReapplyConflict(reapplyTarget{
			TargetID:     job.ID,
			JobID:        job.ID,
			CanonicalURL: job.ApplyURL,
			Company:      job.CompanyName,
			Title:        job.Title,
		}, priors, cooldownDays, now); c != nil {
			conflicts = append(conflicts, *c)
		}
	}
	for _, appID := range body.ApplicationIDs {
		if _, err := database.ParseUUID(appID); err != nil {
			continue
		}
		app, err := h.repo.GetApplication(ctx, appID, p.ID)
		if err != nil || app == nil {
			continue
		}
		if c := detectReapplyConflict(applicationReapplyTarget(app), priors, cooldownDays, now); c != nil {
			conflicts = append(conflicts, *c)
		}
	}
	if strings.TrimSpace(body.Company) != "" || strings.TrimSpace(body.Title) != "" {
		if c := detectReapplyConflict(reapplyTarget{
			TargetID:     "ad-hoc",
			CanonicalURL: body.URL,
			Company:      body.Company,
			Title:        body.Title,
		}, priors, cooldownDays, now); c != nil {
			conflicts = append(conflicts, *c)
		}
	}

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"cooldownDays": cooldownDays,
		"conflicts":    conflicts,
	})
}
