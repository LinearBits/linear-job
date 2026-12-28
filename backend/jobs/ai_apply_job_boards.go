package jobs

import (
	"context"
	"log/slog"
	"net/url"
	"strings"
)

// Queue skip and run reasons the web and extension word themselves.
const (
	// aiApplySkipJobBoard: the only apply link is a job board page. AI Apply
	// never automates a board: its one-click apply runs in the candidate's own
	// signed-in account.
	aiApplySkipJobBoard = "job-board"
	// aiApplySkipPossibleSubmit: an earlier run for the application may have
	// submitted it; the caller can override with confirmNotSubmitted.
	aiApplySkipPossibleSubmit = "possible-previous-submit"
)

// aiApplyJobBoardBrands match under any public suffix (indeed.co.uk,
// ca.indeed.com, glassdoor.com.au); aiApplyJobBoardDomains are exact
// registrable domains whose brand label alone is too generic to match.
var (
	aiApplyJobBoardBrands  = map[string]bool{"linkedin": true, "indeed": true, "glassdoor": true, "ziprecruiter": true}
	aiApplyJobBoardDomains = []string{"seek.com.au", "seek.co.nz", "xing.com"}
	// publicSecondLevels are the generic second levels of country suffixes
	// (co.uk, com.au, or.jp).
	publicSecondLevels = map[string]bool{"co": true, "com": true, "net": true, "org": true, "ac": true, "or": true, "ne": true, "gen": true}
)

// aiApplyJobBoardHost matches a job board's registrable domain or any of its
// subdomains, never a lookalike such as linkedin.example.com.
func aiApplyJobBoardHost(host string) bool {
	host = strings.TrimSuffix(strings.ToLower(strings.TrimSpace(host)), ".")
	if host == "" {
		return false
	}
	for _, domain := range aiApplyJobBoardDomains {
		if host == domain || strings.HasSuffix(host, "."+domain) {
			return true
		}
	}
	labels := strings.Split(host, ".")
	for i, label := range labels[:len(labels)-1] {
		if !aiApplyJobBoardBrands[label] {
			continue
		}
		if suffix := labels[i+1:]; len(suffix) == 1 || (len(suffix) == 2 && publicSecondLevels[suffix[0]]) {
			return true
		}
	}
	return false
}

func aiApplyJobBoardURL(raw string) bool {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	return err == nil && aiApplyJobBoardHost(parsed.Hostname())
}

// aiApplyQueueGuardStore is optional so handler fakes need not implement it.
type aiApplyQueueGuardStore interface {
	// AIApplyApplicationPossiblySubmitted reports whether any run for the
	// application matches aiApplyPossibleSubmitSQL.
	AIApplyApplicationPossiblySubmitted(ctx context.Context, profileID, applicationID string) (bool, error)
	// AIApplyCaptureApplyURL is the employer apply link the extension captured
	// for the application, or "".
	AIApplyCaptureApplyURL(ctx context.Context, profileID, applicationID string) (string, error)
}

func aiApplyPossiblySubmitted(ctx context.Context, store aiApplyStore, profileID, applicationID string) (bool, error) {
	guard, ok := store.(aiApplyQueueGuardStore)
	if !ok {
		return false, nil
	}
	return guard.AIApplyApplicationPossiblySubmitted(ctx, profileID, applicationID)
}

// employerApplyURL keeps applyURL unless it is a job board; then it returns
// the first known employer link (the job's, the extension capture's, the
// tracked page's), or the board link when there is none.
func employerApplyURL(ctx context.Context, store aiApplyStore, profileID string, app *Application, applyURL string) (string, error) {
	if !aiApplyJobBoardURL(applyURL) {
		return applyURL, nil
	}
	candidates := []string{}
	if app.Job != nil {
		candidates = append(candidates, app.Job.ApplyURL)
	}
	if guard, ok := store.(aiApplyQueueGuardStore); ok {
		captured, err := guard.AIApplyCaptureApplyURL(ctx, profileID, app.ID)
		if err != nil {
			return "", err
		}
		candidates = append(candidates, captured)
	}
	for _, candidate := range append(candidates, app.SourceURL, app.CanonicalURL) {
		if safe := safeApplyURL(candidate); safe != "" && !aiApplyJobBoardURL(safe) {
			return safe, nil
		}
	}
	return applyURL, nil
}

// aiApplySkipCopy words a skip code for chat surfaces; the web has its own.
func aiApplySkipCopy(reason string) string {
	switch reason {
	case "application removed":
		return "The saved job was removed. Add it to your pipeline again if you still want to apply."
	case "reapply_cooldown":
		return "You recently applied to a similar role at this company. Check your previous application before trying again."
	case "no apply link for this job":
		return "Add the employer’s application link to this saved job, then queue it again."
	case aiApplySkipJobBoard:
		return "its only apply link is a job board page (LinkedIn, Indeed and similar), where AI Apply does not apply for you"
	case aiApplySkipPossibleSubmit:
		return "an earlier AI Apply run may already have submitted it; check the employer site and your apply inbox first"
	}
	return reason
}

// closeJobBoardRun hands back a claimed run whose apply link is a job board
// (queued before boards were refused) without opening it; no credit is spent.
func (h *Handler) closeJobBoardRun(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, runnerID string) {
	closed, err := store.FinishAIApplyRun(ctx, profileID, run.ID, aiRunCanceled, aiApplySkipJobBoard, "", false, []string{aiRunRunning}, runnerID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply job-board run close failed", "run", run.ID, "error", err)
	}
	h.releaseRunStart(ctx, profileID, run)
	if closed == nil || closed.Status != aiRunCanceled {
		return
	}
	h.notifyRun(ctx, profileID, run, "AI Apply skipped: "+run.JobTitle,
		"Its apply link is a job board page, where AI Apply does not apply for you. Add the employer's own apply link and queue it again, or apply on the board.")
}
