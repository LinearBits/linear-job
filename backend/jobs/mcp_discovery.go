package jobs

import (
	"context"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/ingest"
)

// mcpPage returns an offset the caller can use. The board and tracker both
// cap deep paging, and a concurrent update can leave a counted page empty.
func mcpPage(key string, items []map[string]any, total int64, offset, limit int) map[string]any {
	out := map[string]any{key: items, "total": total, "offset": offset, "limit": limit}
	if next := offset + len(items); len(items) > 0 && int64(next) < total && next <= maxListOffset {
		out["nextOffset"] = next
	}
	return out
}

func jobBrief(j JobSummary) map[string]any {
	out := map[string]any{
		"id": j.ID, "title": clampLen(j.Title, maxTitleLen), "company": clampLen(j.CompanyName, maxShortFieldLen),
		"location": clampLen(j.Location, maxShortFieldLen), "country": j.Country, "remote": j.Remote,
		"workMode": j.WorkMode, "employmentType": j.EmploymentType, "seniority": j.Seniority,
		"status": j.Status, "applicationEligibility": j.applicationEligibility(), "applyUrl": safeApplyURL(j.ApplyURL),
	}
	if j.SalaryMin != nil || j.SalaryMax != nil {
		out["salary"] = map[string]any{"min": j.SalaryMin, "max": j.SalaryMax, "currency": j.SalaryCurrency}
	}
	if j.PostedAt != nil {
		out["postedAt"] = j.PostedAt.Format(time.RFC3339)
	}
	if !j.LastSeenAt.IsZero() {
		out["lastSeenAt"] = j.LastSeenAt.Format(time.RFC3339)
	}
	return out
}

func mcpSearchJobs(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	offset, limit := argInt(args, "offset", 0, 0, maxListOffset), argInt(args, "limit", 10, 1, 20)
	f := JobFilter{
		Q:                argString(args, "query"),
		Location:         argString(args, "location"),
		Country:          normalizeGlobalCountry(argString(args, "country")),
		Company:          argString(args, "company"),
		PostedWithinDays: int32(argInt(args, "postedWithinDays", 0, 1, 30)),
		Status:           "active",
		Sort:             firstNonBlank(argString(args, "sort"), "fresh"),
		MutedBy:          p.ID,
		Limit:            int32(limit),
		Offset:           int32(offset),
		CountOnly:        true,
	}
	canApplyOnly, _ := args["canApplyOnly"].(bool)
	applyableOnly, _ := args["applyableOnly"].(bool)
	f.ApplyableOnly = canApplyOnly || applyableOnly
	if remote, _ := args["remote"].(bool); remote {
		f.Remote = "true"
	}
	page, err := h.repo.ListJobs(ctx, f)
	if err != nil {
		return nil, err
	}
	jobs := make([]map[string]any, 0, len(page.Jobs))
	for _, j := range page.Jobs {
		jobs = append(jobs, jobBrief(j))
	}
	return mcpPage("jobs", jobs, page.Total, offset, limit), nil
}

func mcpGetJob(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	id := argString(args, "jobId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give a job id from search_jobs."}
	}
	// GetJob can resolve a duplicate to its canonical posting. Check the
	// requested row and the resolved owner before returning any of its data.
	visible, err := h.jobVisibleTo(ctx, id, p.ID)
	if err != nil {
		return nil, err
	}
	if !visible {
		return nil, mcpUserError{"No such job."}
	}
	job, err := h.repo.GetJob(ctx, id)
	if err != nil {
		return nil, err
	}
	if job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != p.ID) {
		return nil, mcpUserError{"No such job."}
	}
	out := jobBrief(job.JobSummary)
	out["excerpt"] = ingest.Excerpt(job.Description)
	out["skills"] = clampSlice(job.Skills, 20, 80)
	out["riskFlags"] = clampSlice(job.RiskFlags, 10, 80)
	if url := safeApplyURL(job.LinkOutURL); url != "" {
		out["sourceUrl"] = url
	}
	if job.Sponsorship != nil {
		out["sponsorship"] = *job.Sponsorship
	}
	if h.mcpEnabled(ctx, jobcontract.FlagJobsMarket) {
		if benchmark := h.jobSalaryBenchmark(ctx, job); benchmark != nil {
			out["salaryBenchmark"] = benchmark
		}
	}
	return out, nil
}

func mcpListApplications(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	status := argString(args, "status")
	if status != "" && !applicationStatuses[status] {
		return nil, mcpUserError{"Unknown status."}
	}
	offset, limit := argInt(args, "offset", 0, 0, maxListOffset), argInt(args, "limit", 20, 1, 50)
	page, err := h.repo.ListApplications(ctx, p.ID, limit, offset, status, argString(args, "query"))
	if err != nil {
		return nil, err
	}
	apps := make([]map[string]any, 0, len(page.Applications))
	for _, a := range page.Applications {
		apps = append(apps, appBrief(a))
	}
	return mcpPage("applications", apps, int64(page.Total), offset, limit), nil
}

func mcpGetPipelineSummary(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	counts, err := h.repo.ApplicationStats(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	store, ok := h.repo.(followUpQueueStore)
	if !ok {
		return nil, mcpUserError{"Application follow-ups are unavailable."}
	}
	rows, err := store.ListFollowUpCandidates(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	// Reuse the tracker's priorities, cooldowns and snoozes. Only application
	// reminders belong here. Omit addresses, notes, contacts and draft mail.
	queue := buildFollowUpQueue(rows, "", time.Now().UTC())
	limit := min(len(queue), argInt(args, "limit", 5, 1, 10))
	followUps := make([]map[string]any, 0, limit)
	for _, item := range queue[:limit] {
		brief := map[string]any{
			"applicationId": item.ApplicationID, "title": clampLen(item.JobTitle, maxTitleLen),
			"company": clampLen(item.Company, maxShortFieldLen), "status": item.Status,
			"cadenceKind": item.CadenceKind, "priority": item.Priority, "daysWaiting": item.DaysWaiting,
		}
		if item.DueAt != nil {
			brief["dueAt"] = item.DueAt.Format(time.RFC3339)
		}
		followUps = append(followUps, brief)
	}
	return map[string]any{"counts": counts, "followUps": followUps}, nil
}
