package jobs

import (
	"context"
	"net/http"
	"sort"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

type launchpadMarketSkill struct {
	Skill     string `json:"skill"`
	JobCount  int    `json:"jobCount"`
	HaveSkill bool   `json:"haveSkill"`
}

type launchpadTrackBlueprint struct {
	Title    string
	Topics   []string
	Problems []RecommendedPracticeItem
}

var launchpadTracks = map[string]launchpadTrackBlueprint{
	"swe": {
		Title:  "Core SWE & Problem Solving",
		Topics: []string{"Arrays & Hash Maps", "Two Pointers & Sliding Window", "Trees, Graphs & LRU Cache"},
		Problems: []RecommendedPracticeItem{
			catalogPracticeLibrary["prep-arrays-two-sum"],
			catalogPracticeLibrary["two-sum-sorted"],
			catalogPracticeLibrary["prep-design-lru-cache"],
		},
	},
	"backend": {
		Title:  "Backend, Concurrency & Caching",
		Topics: []string{"LRU & O(1) Data Structures", "Rate Limiting & Task Scheduling", "Distributed Storage & SQL"},
		Problems: []RecommendedPracticeItem{
			catalogPracticeLibrary["prep-design-lru-cache"],
			catalogPracticeLibrary["prep-arrays-task-scheduler"],
			catalogPracticeLibrary["prep-design-design-in-memory-file-system"],
		},
	},
	"systems": {
		Title:  "Systems & Infrastructure Design",
		Topics: []string{"In-Memory File Systems", "Back-of-the-Envelope Capacity", "Queue Backpressure & Caching"},
		Problems: []RecommendedPracticeItem{
			catalogPracticeLibrary["prep-design-design-in-memory-file-system"],
			catalogPracticeLibrary["prep-design-lru-cache"],
			catalogPracticeLibrary["prep-arrays-task-scheduler"],
		},
	},
	"data": {
		Title:  "Data Engineering & Streaming Analytics",
		Topics: []string{"SQL Window Functions & Rankings", "Streaming Median & Heaps", "Pipeline Partitioning"},
		Problems: []RecommendedPracticeItem{
			catalogPracticeLibrary["prep-database-department-top-three-salaries"],
			catalogPracticeLibrary["prep-design-find-median-from-data-stream"],
			catalogPracticeLibrary["prep-arrays-two-sum"],
		},
	},
	"ml": {
		Title:  "Machine Learning & AI Engineering",
		Topics: []string{"Feature Data & SQL", "Streaming Metrics & Heaps", "Scheduling and Serving Inference"},
		Problems: []RecommendedPracticeItem{
			catalogPracticeLibrary["prep-database-department-top-three-salaries"],
			catalogPracticeLibrary["prep-design-find-median-from-data-stream"],
			catalogPracticeLibrary["prep-arrays-task-scheduler"],
		},
	},
	"fullstack": {
		Title:  "Full-Stack Product Engineering",
		Topics: []string{"Hash Maps & API State", "O(1) Cache Design", "End-to-End Reliability"},
		Problems: []RecommendedPracticeItem{
			catalogPracticeLibrary["prep-design-insert-delete-getrandom-o1"],
			catalogPracticeLibrary["prep-design-lru-cache"],
			catalogPracticeLibrary["two-sum-sorted"],
		},
	},
	"frontend": {
		Title:  "Frontend Engineering",
		Topics: []string{"Hash Maps & UI State", "Scheduling User Interactions", "Client-Side Caching"},
		Problems: []RecommendedPracticeItem{
			catalogPracticeLibrary["prep-arrays-two-sum"],
			catalogPracticeLibrary["prep-arrays-task-scheduler"],
			catalogPracticeLibrary["prep-design-lru-cache"],
		},
	},
}

func cleanStringList(items []string, limit int) []string {
	out := make([]string, 0, min(len(items), limit))
	seen := map[string]bool{}
	for _, raw := range items {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, clampLen(trimmed, 80))
		if len(out) >= limit {
			break
		}
	}
	return out
}

func trackFromRoles(track string, roles []string) string {
	t := strings.ToLower(strings.TrimSpace(track))
	if _, ok := launchpadTracks[t]; ok {
		return t
	}
	joined := " " + strings.ToLower(strings.Join(roles, " ")) + " "
	switch {
	case strings.Contains(joined, "machine learning") || strings.Contains(joined, " ml ") || strings.Contains(joined, " ai "):
		return "ml"
	case strings.Contains(joined, "data") || strings.Contains(joined, "analytics"):
		return "data"
	case strings.Contains(joined, "infra") || strings.Contains(joined, "systems") || strings.Contains(joined, "platform") || strings.Contains(joined, "sre"):
		return "systems"
	case strings.Contains(joined, "backend") || strings.Contains(joined, "api") || strings.Contains(joined, "distributed"):
		return "backend"
	case strings.Contains(joined, "frontend") || strings.Contains(joined, "front-end"):
		return "frontend"
	case strings.Contains(joined, "full") || strings.Contains(joined, "product"):
		return "fullstack"
	default:
		return "swe"
	}
}

func launchpadExperienceLevels(level string) []string {
	switch level = strings.ToLower(strings.TrimSpace(level)); level {
	case "junior":
		return []string{"intern", "entry", "junior"}
	case "mid_senior":
		return []string{"mid", "senior", "lead", "manager"}
	case "staff":
		return []string{"staff", "principal", "director", "executive"}
	default:
		return onlyValues([]string{level}, experienceLevelValues)
	}
}

func (h *Handler) launchpadMarket(ctx context.Context, profileID, country string, prefs ApplyPreferences) (int, []float64, []string, error) {
	filter := JobFilter{Country: country, Status: "active", Limit: 100, SkipAggregates: true, MutedBy: profileID}
	switch prefs.RemotePref {
	case "remote":
		filter.Remote = "true"
	case "onsite":
		filter.Remote = "false"
	case "hybrid":
		filter.WorkMode = "hybrid"
	}
	seen := make(map[string]struct{})
	salaries := make([]float64, 0)
	skillSample := make([]string, 0, 15)
	for _, title := range prefs.Titles {
		filter.Q = title
		for filter.Offset = 0; ; filter.Offset += filter.Limit {
			page, err := h.repo.ListJobs(ctx, filter)
			if err != nil {
				return 0, nil, nil, err
			}
			for _, job := range page.Jobs {
				if _, exists := seen[job.ID]; exists || !job.applicationEligibility().CanApply || !matchesPreferences(job, prefs) {
					continue
				}
				seen[job.ID] = struct{}{}
				if len(skillSample) < cap(skillSample) {
					skillSample = append(skillSample, job.ID)
				}
				if !strings.EqualFold(job.SalaryCurrency, prefs.SalaryCurrency) {
					continue
				}
				switch {
				case job.SalaryMin != nil && *job.SalaryMin > 0 && job.SalaryMax != nil && *job.SalaryMax > 0:
					salaries = append(salaries, (float64(*job.SalaryMin)+float64(*job.SalaryMax))/2)
				case job.SalaryMin != nil && *job.SalaryMin > 0:
					salaries = append(salaries, float64(*job.SalaryMin))
				case job.SalaryMax != nil && *job.SalaryMax > 0:
					salaries = append(salaries, float64(*job.SalaryMax))
				}
			}
			if len(page.Jobs) < int(filter.Limit) || int64(filter.Offset)+int64(len(page.Jobs)) >= page.Total {
				break
			}
		}
	}
	return len(seen), salaries, skillSample, nil
}

// handleCareerLaunchpad serves POST /api/jobs/launchpad (#20).
// Saves Day-1 targeting preferences and returns live catalog count,
// salary benchmarks, top demanded vs missing skills, and a Learn roadmap.
func (h *Handler) handleCareerLaunchpad(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}

	var body struct {
		TargetRoles     []string `json:"targetRoles"`
		TargetTrack     string   `json:"targetTrack"`
		ExperienceLevel string   `json:"experienceLevel"`
		WorkMode        string   `json:"workMode"`
		Country         string   `json:"country"`
		MinSalary       *int     `json:"minSalary"`
		Skills          []string `json:"skills"`
		WeeklyStudyGoal int      `json:"weeklyStudyGoal"`
		DailyApplyGoal  int      `json:"dailyApplyGoal"`
		ResumeID        string   `json:"resumeId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	targetRoles := cleanStringList(body.TargetRoles, 6)
	if len(targetRoles) == 0 {
		httputil.WriteErr(w, http.StatusBadRequest, "provide at least one target role")
		return
	}
	if resumeID := strings.TrimSpace(body.ResumeID); resumeID != "" && !h.requireOwnedResume(w, r, resumeID) {
		return
	}

	prefs, err := h.repo.GetApplyPreferences(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "preferences lookup failed")
		return
	}
	prefs.Titles = targetRoles
	fields := []string{"titles", "remotePref"}
	workMode := strings.ToLower(strings.TrimSpace(body.WorkMode))
	switch workMode {
	case "remote", "hybrid":
		prefs.RemotePref = workMode
	case "onsite", "on_site":
		prefs.RemotePref = "onsite"
	default:
		prefs.RemotePref = "any"
	}
	country := strings.ToUpper(strings.TrimSpace(body.Country))
	if country != "" {
		prefs.Locations = []string{clampLen(country, 60)}
		prefs.LocationPrefs = []LocationPref{{Name: prefs.Locations[0]}}
		fields = append(fields, "locations", "locationPrefs")
	}
	if levels := launchpadExperienceLevels(body.ExperienceLevel); len(levels) > 0 {
		prefs.ExperienceLevels = levels
		fields = append(fields, "experienceLevels")
	}
	if body.MinSalary != nil {
		if *body.MinSalary < 0 || *body.MinSalary > maxSalaryValue {
			httputil.WriteErr(w, http.StatusBadRequest, "Enter a minimum salary between 0 and 10,000,000.")
			return
		}
		prefs.SalaryCurrency = "USD"
		prefs.MinSalary = body.MinSalary
		if *body.MinSalary == 0 {
			prefs.MinSalary = nil
		}
		fields = append(fields, "minSalary", "salaryCurrency")
	}
	if prefs.SalaryCurrency == "" {
		prefs.SalaryCurrency = "USD"
		fields = append(fields, "salaryCurrency")
	}
	if body.DailyApplyGoal > 0 || prefs.DailyCap <= 0 {
		prefs.DailyCap = 10
		if body.DailyApplyGoal > 0 {
			prefs.DailyCap = max(1, min(body.DailyApplyGoal, 50))
		}
		fields = append(fields, "dailyCap")
	}
	if prefs.MatchFloor <= 0 {
		prefs.MatchFloor = defaultMatchFloor
		fields = append(fields, "matchFloor")
	}
	matchingJobs, salaries, jobIDs, err := h.launchpadMarket(ctx, p.ID, country, prefs)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "market lookup failed")
		return
	}
	savedPrefs, err := h.patchApplyPreferences(ctx, p.ID, prefs, fields)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "preferences save failed")
		return
	}

	if roleStore, ok := h.roles(); ok {
		if defRole, rerr := roleStore.EnsureDefaultSearchRole(ctx, p.ID); rerr == nil && defRole.ID != "" {
			targeting := RoleTargeting{
				Titles:           savedPrefs.Titles,
				Locations:        savedPrefs.Locations,
				RemotePref:       savedPrefs.RemotePref,
				MatchFloor:       savedPrefs.MatchFloor,
				ExperienceLevels: savedPrefs.ExperienceLevels,
				JobTypes:         savedPrefs.JobTypes,
				Industries:       savedPrefs.Industries,
				LocationPrefs:    savedPrefs.LocationPrefs,
				RadiusKm:         savedPrefs.RadiusKm,
				MinSalary:        savedPrefs.MinSalary,
				SalaryCurrency:   savedPrefs.SalaryCurrency,
			}
			var resPtr *string
			if rid := strings.TrimSpace(body.ResumeID); rid != "" {
				if _, uerr := database.ParseUUID(rid); uerr == nil {
					resPtr = &rid
				}
			}
			_, _ = roleStore.UpdateSearchRole(ctx, p.ID, defRole.ID, nil, resPtr, nil, &targeting)
		}
	}

	userSkillSet := map[string]bool{}
	for _, s := range cleanStringList(body.Skills, 30) {
		userSkillSet[strings.ToLower(s)] = true
	}
	resumeID := strings.TrimSpace(body.ResumeID)
	hasResume := false
	if h.resumes != nil {
		if resumeID == "" {
			resumeID, hasResume, _ = h.resumes.LatestResumeIDForOwner(ctx, p.ID)
		} else if _, uerr := database.ParseUUID(resumeID); uerr == nil {
			hasResume = true
		}
		if hasResume && resumeID != "" {
			if mapping, found, merr := h.resumes.ResumeMappingForOwner(ctx, resumeID, p.ID); merr == nil && found && len(mapping) > 0 {
				for k := range resumeSkillSet(mapping) {
					userSkillSet[k] = true
				}
				for d := range resumeDeclaredSkills(mapping) {
					userSkillSet[strings.ToLower(strings.TrimSpace(d))] = true
				}
			}
		}
	}

	var medianSalary *int
	if m := medianFloat64(salaries); m != nil {
		v := int(*m)
		medianSalary = &v
	}

	skillCounts := map[string]int{}
	if len(jobIDs) > 0 {
		if matchData, merr := h.listJobsForMatch(ctx, jobIDs, p.ID); merr == nil {
			for _, jd := range matchData {
				eval := evaluateJobMatch(nil, jd)
				for _, req := range eval.MissingSkills {
					skillCounts[req]++
				}
			}
		}
	}

	marketSkills := make([]launchpadMarketSkill, 0, len(skillCounts))
	missingSkills := make([]string, 0, 6)
	for skill, count := range skillCounts {
		have := userSkillSet[strings.ToLower(skill)]
		marketSkills = append(marketSkills, launchpadMarketSkill{
			Skill:     skill,
			JobCount:  count,
			HaveSkill: have,
		})
	}
	sort.Slice(marketSkills, func(i, j int) bool {
		if marketSkills[i].JobCount != marketSkills[j].JobCount {
			return marketSkills[i].JobCount > marketSkills[j].JobCount
		}
		return marketSkills[i].Skill < marketSkills[j].Skill
	})
	if len(marketSkills) > 8 {
		marketSkills = marketSkills[:8]
	}
	for _, ms := range marketSkills {
		if !ms.HaveSkill && len(missingSkills) < 5 {
			missingSkills = append(missingSkills, ms.Skill)
		}
	}

	trackKey := trackFromRoles(body.TargetTrack, targetRoles)
	blueprint := launchpadTracks[trackKey]
	weeklyGoal := body.WeeklyStudyGoal
	if weeklyGoal < 1 || weeklyGoal > 14 {
		weeklyGoal = 5
	}

	nextSteps := []string{}
	if !hasResume {
		nextSteps = append(nextSteps, "Upload or create your primary résumé to unlock live fit scoring across all matching roles.")
	}
	if len(missingSkills) > 0 {
		nextSteps = append(nextSteps, "Close top skill gaps ("+strings.Join(missingSkills[:min(len(missingSkills), 3)], ", ")+") in your Learn plan.")
	}
	nextSteps = append(nextSteps, "Review your top matches on the Job Board or activate an Apply Inbox alias.")

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"preferences": savedPrefs,
		"marketSnapshot": map[string]any{
			"matchingJobs":     matchingJobs,
			"sampleSize":       len(salaries),
			"medianSalary":     medianSalary,
			"salaryCurrency":   firstNonBlank(savedPrefs.SalaryCurrency, "USD"),
			"topMarketSkills":  marketSkills,
			"missingSkills":    missingSkills,
			"hasPrimaryResume": hasResume,
			"resumeId":         resumeID,
		},
		"studyPlan": map[string]any{
			"trackKey":            trackKey,
			"title":               blueprint.Title,
			"weeklyStudyGoalDays": weeklyGoal,
			"topics":              blueprint.Topics,
			"problems":            blueprint.Problems,
		},
		"nextSteps": nextSteps,
	})
}
