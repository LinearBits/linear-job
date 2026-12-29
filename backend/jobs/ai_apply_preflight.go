package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"time"
)

// Preflight reads up to maxPreflightInspected applications and as many jobs for
// the breakdown; past that it only counts distinct ids, up to
// maxPreflightCounted, so a long queue costs no more reads.
const (
	maxPreflightInspected = 25
	maxPreflightCounted   = 5000
)

func (h *Handler) inspectPreflightTargets(ctx context.Context, profileID string, jobIDs, appIDs []string) PreflightTargetSummary {
	summary, _ := h.inspectPreflightTargetsWithApps(ctx, profileID, jobIDs, appIDs)
	return summary
}

func (h *Handler) inspectPreflightTargetsWithApps(ctx context.Context, profileID string, jobIDs, appIDs []string) (PreflightTargetSummary, map[string]*Application) {
	summary := PreflightTargetSummary{Providers: []string{}}
	seenProvider := map[string]bool{}
	addTarget := func(title, company, channel, provider, destination string) {
		summary.Total++
		summary.Inspected++
		if destination == "" {
			summary.MissingApplyURLCount++
			return
		}
		if channel == "browser" {
			u, err := url.Parse(destination)
			if err != nil || u.Hostname() == "" {
				summary.MissingApplyURLCount++
				return
			}
			destination = u.Hostname()
		}
		summary.Targets = append(summary.Targets, PreflightTarget{Title: title, Company: company, Destination: destination})
		if channel == "email" {
			summary.EmailCount++
		} else {
			summary.BrowserCount++
		}
		if provider != "" && !seenProvider[provider] {
			seenProvider[provider] = true
			summary.Providers = append(summary.Providers, provider)
		}
	}

	// A failed lookup leaves its ids absent, which counts them as unavailable.
	loadedApps, err := h.applicationsByID(ctx, profileID, firstDistinctIDs(appIDs, maxPreflightInspected, nil))
	if err != nil {
		slog.WarnContext(ctx, "jobs: preflight application lookup failed", "profile", profileID, "error", err)
	}
	coveredJob := map[string]bool{}
	for _, app := range loadedApps {
		if app.JobID != "" {
			coveredJob[app.JobID] = true
		}
	}
	targetIDs := firstDistinctIDs(jobIDs, maxPreflightInspected, coveredJob)
	for id := range coveredJob {
		targetIDs = append(targetIDs, id)
	}
	targets, err := h.loadJobTargets(ctx, targetIDs, profileID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: preflight job lookup failed", "profile", profileID, "error", err)
	}

	// Applications first: a job named both directly and through its
	// application (the queue sends both) is one target, not two.
	// Ids past the inspected ones are counted unread: an application's job is
	// then unknown, so a client naming both for a long queue counts both.
	seenApp := map[string]bool{}
	for _, aid := range appIDs {
		aid = strings.TrimSpace(aid)
		if aid == "" || seenApp[aid] {
			continue
		}
		if len(seenApp) >= maxPreflightCounted {
			break
		}
		seenApp[aid] = true
		if len(seenApp) > maxPreflightInspected {
			summary.Total++
			continue
		}
		app := loadedApps[aid]
		if app == nil {
			summary.Total++
			summary.Inspected++
			summary.UnavailableCount++
			continue
		}
		target, found := targets[app.JobID]
		if app.JobID != "" && (!found || !target.Job.applicationEligibility().CanApply) {
			summary.Total++
			summary.Inspected++
			summary.UnavailableCount++
			continue
		}
		applyURL := firstNonBlank(app.SourceURL, app.CanonicalURL)
		if app.Job != nil && app.Job.ApplyURL != "" {
			applyURL = app.Job.ApplyURL
		}
		if email := firstNonBlank(ResolveApplyEmail(target.StoredApplyEmail, target.StoredApplyURL), ExtractMailto(applyURL)); email != "" {
			addTarget(app.JobTitle, app.JobCompany, "email", "email", email)
			continue
		}
		safe := safeApplyURL(applyURL)
		source := app.ATSProvider
		if app.Job != nil && app.Job.Source != "" {
			source = app.Job.Source
		}
		provider := detectApplyATS(safe, source)
		addTarget(app.JobTitle, app.JobCompany, "browser", provider, safe)
	}

	seenJob := 0
	for _, jid := range jobIDs {
		jid = strings.TrimSpace(jid)
		if jid == "" || coveredJob[jid] {
			continue
		}
		if seenJob >= maxPreflightCounted {
			break
		}
		coveredJob[jid] = true
		seenJob++
		if seenJob > maxPreflightInspected {
			summary.Total++
			continue
		}
		target, found := targets[jid]
		job := target.Job
		if !found || !job.applicationEligibility().CanApply {
			summary.Total++
			summary.Inspected++
			summary.UnavailableCount++
			continue
		}
		if email := ResolveApplyEmail(job.ApplyEmail, job.ApplyURL); email != "" {
			addTarget(job.Title, job.CompanyName, "email", "email", email)
			continue
		}
		safe := safeApplyURL(job.ApplyURL)
		provider := detectApplyATS(safe, job.Source)
		addTarget(job.Title, job.CompanyName, "browser", provider, safe)
	}

	return summary, loadedApps
}

// firstDistinctIDs returns the first limit distinct, trimmed ids not in skip.
func firstDistinctIDs(ids []string, limit int, skip map[string]bool) []string {
	seen := make(map[string]bool, min(len(ids), limit))
	out := make([]string, 0, min(len(ids), limit))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] || skip[id] {
			continue
		}
		if len(out) >= limit {
			break
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

func (h *Handler) checkPreflightResume(ctx context.Context, profileID string, vault *ApplicantProfile, appIDs []string) (bool, string) {
	return h.checkPreflightResumeWithApps(ctx, profileID, vault, appIDs, nil)
}

func (h *Handler) checkPreflightResumeWithApps(ctx context.Context, profileID string, _ *ApplicantProfile, appIDs []string, loadedApps map[string]*Application) (bool, string) {
	if h.resumes == nil {
		return false, "Résumé attachment service is unavailable"
	}
	// Each check loads (or, for a tailored variant, renders) a whole document
	// and the page sends every open run, so like the target breakdown this
	// checks the first aiApplyBatchLimit, each distinct résumé once.
	checked, selected := 0, 0
	var filename string
	seen := make(map[string]bool)
	resolved := make(map[string]bool)
	for _, aid := range appIDs {
		aid = strings.TrimSpace(aid)
		folded := strings.ToLower(aid)
		if aid == "" || seen[folded] {
			continue
		}
		seen[folded] = true
		selected++
		if checked >= aiApplyBatchLimit {
			continue
		}
		app, cached := loadedApps[aid]
		if !cached || app == nil {
			var err error
			app, err = h.repo.GetApplication(ctx, aid, profileID)
			if err != nil || app == nil {
				return false, "Could not verify a selected application's résumé; refresh and retry"
			}
		}
		key := resumeSelectionKey(app)
		if !resolved[key] {
			att := h.resolveResumeAttachment(ctx, profileID, app)
			if att == nil || len(att.Content) == 0 {
				return false, "A selected application has no usable résumé attachment; choose a résumé in its application kit"
			}
			filename = att.Filename
			resolved[key] = true
		}
		checked++
	}
	if checked == 1 && selected == 1 {
		return true, fmt.Sprintf("Selected résumé · %s", filename)
	}
	if checked > 0 && checked < selected {
		return true, fmt.Sprintf("Résumé attachments available for the first %d of %d selected applications", checked, selected)
	}
	if checked > 0 {
		return true, fmt.Sprintf("Résumé attachments available for all %d selected applications", checked)
	}
	if att := h.resolveResumeAttachment(ctx, profileID, &Application{}); att != nil && len(att.Content) > 0 {
		return true, fmt.Sprintf("Primary résumé attachment available (%s)", att.Filename)
	}
	return false, "No usable résumé attachment found; upload or export one in Résumé Studio"
}

// resumeSelectionKey names the document resolveResumeAttachment picks for app.
func resumeSelectionKey(app *Application) string {
	switch {
	case app.ResumeVariantID != nil && *app.ResumeVariantID != "":
		return "variant:" + *app.ResumeVariantID
	case app.ResumeID != nil && *app.ResumeID != "":
		return "resume:" + *app.ResumeID
	}
	return "latest"
}

func (h *Handler) checkPreflightAnswers(ctx context.Context, profileID string) (int, int) {
	answers, err := h.repo.ListAnswers(ctx, profileID)
	answerCount := 0
	if err == nil {
		answerCount = len(answers)
	}
	openRequests := 0
	if ls, ok := h.learningStore(); ok {
		if reqs, err := ls.ListAnswerRequests(ctx, profileID, maxAnswerRequests, answeredRequestLabels(answers)...); err == nil {
			openRequests = len(reqs)
		}
	}
	return answerCount, openRequests
}

// extensionRunner reports whether a companion with an unexpired token is
// paired, and when one was last used.
func (h *Handler) extensionRunner(ctx context.Context, profileID string) aiApplyRunner {
	runner := aiApplyRunner{}
	ext := h.storesView().extensionDataStore
	ok := ext != nil
	if !ok {
		return runner
	}
	devices, err := ext.ListExtensionDevices(ctx, profileID)
	if err != nil {
		return runner
	}
	now := time.Now()
	for _, d := range devices {
		if !d.ExpiresAt.After(now) {
			continue
		}
		runner.Connected = true
		if d.LastUsedAt != nil && (runner.LastSeenAt == nil || d.LastUsedAt.After(*runner.LastSeenAt)) {
			runner.LastSeenAt = d.LastUsedAt
		}
	}
	return runner
}

func haveOrHas(n int) string {
	if n == 1 {
		return "has"
	}
	return "have"
}

func isOrAre(n int) string {
	if n == 1 {
		return "is"
	}
	return "are"
}

// aiApplyModeLabel names an AI Apply mode the way the settings card does.
func aiApplyModeLabel(mode string) string {
	switch mode {
	case "manual":
		return "Manual: you pick the jobs"
	case "hybrid":
		return "Hybrid: auto + review"
	case "auto":
		return "Automatic: picks for you"
	case "disabled", "":
		return "Off"
	default:
		return mode
	}
}
