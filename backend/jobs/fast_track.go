package jobs

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// SprintTask is one prioritized action in the candidate's Daily Battle Plan.
type SprintTask struct {
	ID          string `json:"id"`
	Priority    int    `json:"priority"` // 1..3
	Category    string `json:"category"` // "follow_up" | "outreach" | "apply" | "triage" | "prep"
	Title       string `json:"title"`
	Detail      string `json:"detail"`
	Count       int    `json:"count"`
	ActionLabel string `json:"actionLabel"`
	ActionPath  string `json:"actionPath"`
	ExternalURL string `json:"externalUrl,omitempty"`
	Completed   bool   `json:"completed"`
}

// FastHirePlaybook is an actionable strategy card wired to real filters/tools.
type FastHirePlaybook struct {
	ID          string   `json:"id"`
	Tag         string   `json:"tag"` // "Fastest" | "Contract" | "Part-time" | "Bypass ATS" | "High Yield"
	Title       string   `json:"title"`
	WhyItWorks  string   `json:"whyItWorks"`
	Steps       []string `json:"steps"`
	ActionLabel string   `json:"actionLabel"`
	ActionPath  string   `json:"actionPath,omitempty"`
	ExternalURL string   `json:"externalUrl,omitempty"`
	JobTypes    []string `json:"jobTypes,omitempty"`
}

// DailyBattlePlan powers the Home accelerator and Extension daily summary.
type DailyBattlePlan struct {
	GeneratedAt       time.Time          `json:"generatedAt"`
	WeeklyGoal        int                `json:"weeklyGoal"`
	AppliedThisWeek   int                `json:"appliedThisWeek"`
	AppliedToday      int                `json:"appliedToday"`
	Streak            int                `json:"streak"`
	Timezone          string             `json:"timezone"`
	FollowUpsDueCount int                `json:"followUpsDueCount"`
	NeedsContactCount int                `json:"needsContactCount"`
	StaleSavedCount   int                `json:"staleSavedCount"`
	ActiveTracks      []string           `json:"activeTracks"`
	TopSkills         []string           `json:"topSkills"`
	SprintTasks       []SprintTask       `json:"sprintTasks"`
	Playbooks         []FastHirePlaybook `json:"playbooks"`
}

// PeopleSearchLink is a zero-scraping targeted people/post discovery URL.
type PeopleSearchLink struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Description string `json:"description"`
	URL         string `json:"url"`
}

// WarmContactMatch surfaces an existing CRM contact at the target employer.
type WarmContactMatch struct {
	ContactID    string `json:"contactId"`
	FullName     string `json:"fullName"`
	Role         string `json:"role,omitempty"`
	Relationship string `json:"relationship"`
	Email        string `json:"email,omitempty"`
	LinkedInURL  string `json:"linkedinUrl,omitempty"`
	LeadStatus   string `json:"leadStatus,omitempty"`
}

// OutreachScript is a ready-to-send message tailored to role, type & stage.
type OutreachScript struct {
	ID       string `json:"id"`
	Label    string `json:"label"`
	Channel  string `json:"channel"`  // "linkedin" | "email"
	Audience string `json:"audience"` // "hiring_manager" | "recruiter" | "staffing" | "referral"
	Subject  string `json:"subject"`
	Body     string `json:"body"`
	Polished bool   `json:"polished,omitempty"`
}

// RoleFastTrackPlaybook is the per-role "Land This Fast" guide shared by Web & Extension.
type RoleFastTrackPlaybook struct {
	Title          string             `json:"title"`
	Company        string             `json:"company"`
	EmploymentType string             `json:"employmentType,omitempty"`
	ContractType   string             `json:"contractType,omitempty"`
	SpeedScore     int                `json:"speedScore"`
	SpeedVerdict   string             `json:"speedVerdict"` // "fast_lane" | "active" | "crowded"
	Signals        []string           `json:"signals"`
	PeopleLinks    []PeopleSearchLink `json:"peopleLinks"`
	WarmContacts   []WarmContactMatch `json:"warmContacts"`
	Scripts        []OutreachScript   `json:"scripts"`
	QuickWins      []string           `json:"quickWins"`
	MatchedSkills  []string           `json:"matchedSkills,omitempty"`
	MissingSkills  []string           `json:"missingSkills,omitempty"`
}

type dailyPlanStats struct {
	AppliedThisWeek   int
	AppliedToday      int
	NeedsContactCount int
	StaleSavedCount   int
	UpcomingInterview int
	// AppliedDays are the distinct local dates with an application marked
	// applied, newest first.
	AppliedDays []time.Time
	Streak      int
}

func (r *Repository) queryDailyPlanStats(ctx context.Context, profileID, tz string) (dailyPlanStats, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return dailyPlanStats{}, err
	}
	var st dailyPlanStats
	err = r.db.Pool().QueryRow(ctx, `
select
  count(*) filter (where a.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response') and coalesce(a.applied_at, a.created_at) >= now() - interval '7 days')::int,
  count(*) filter (where a.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response') and coalesce(a.applied_at, a.created_at) >= date_trunc('day', now() at time zone $2) at time zone $2)::int,
  count(*) filter (
    where a.status = 'applied'
      and coalesce(a.applied_at, a.created_at) >= now() - interval '21 days'
      and (a.snoozed_until is null or a.snoozed_until <= now())
      and not exists (
        select 1 from linear_job.jobtrace_application_contacts ac where ac.application_id = a.id
      )
      and not exists (
        select 1 from linear_job.jobtrace_application_events e
        where e.application_id = a.id and e.profile_id = a.profile_id and e.kind = 'outreach'
      )
  )::int,
  count(*) filter (
    where a.status = 'saved'
      and a.created_at <= now() - interval '3 days'
      and (a.snoozed_until is null or a.snoozed_until <= now())
  )::int,
  (select count(*)::int from linear_job.jobtrace_interview_events ie
   where ie.profile_id = $1 and ie.status = 'scheduled' and ie.starts_at >= now() and ie.starts_at <= now() + interval '7 days'),
  (select coalesce(array_agg(d.day order by d.day desc), '{}'::date[])
   from (
     select distinct (coalesce(x.applied_at, x.created_at) at time zone $2)::date as day
     from linear_job.jobtrace_applications x
     where x.profile_id = $1
       and x.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response')
       and coalesce(x.applied_at, x.created_at) >= now() - interval '400 days'
   ) d)
from linear_job.jobtrace_applications a
where a.profile_id = $1`, pid, tz).Scan(
		&st.AppliedThisWeek, &st.AppliedToday, &st.NeedsContactCount, &st.StaleSavedCount, &st.UpcomingInterview, &st.AppliedDays,
	)
	return st, err
}

// applyStreak counts consecutive local days with an application marked
// applied, ending today or yesterday in loc. days are distinct calendar dates,
// newest first.
func applyStreak(days []time.Time, now time.Time, loc *time.Location) int {
	y, m, d := now.In(loc).Date()
	want := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	streak := 0
	for _, day := range days {
		day = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC)
		switch {
		case day.After(want):
		case day.Equal(want):
			streak++
			want = want.AddDate(0, 0, -1)
		case streak == 0 && day.Equal(want.AddDate(0, 0, -1)):
			streak, want = 1, day.AddDate(0, 0, -1)
		default:
			return streak
		}
	}
	return streak
}

func linkedInHiringPostsSearchURL(skills []string, targetTitle string) string {
	terms := []string{"hiring"}
	if t := strings.TrimSpace(targetTitle); t != "" {
		terms = append(terms, fmt.Sprintf("%q", t))
	} else if len(skills) > 0 {
		terms = append(terms, skills[0])
	} else {
		terms = append(terms, "software engineer")
	}
	if len(skills) > 1 {
		terms = append(terms, skills[1])
	}
	q := url.QueryEscape(strings.Join(terms, " "))
	return "https://www.linkedin.com/search/results/content/?keywords=" + q + "&datePosted=%22past-24h%22&sortBy=%22date_posted%22"
}

func buildDailyBattlePlan(
	stats dailyPlanStats,
	followUpsCount int,
	prefs ApplyPreferences,
	topSkills []string,
	now time.Time,
) DailyBattlePlan {
	weeklyGoal := prefs.WeeklyGoal
	if weeklyGoal <= 0 {
		weeklyGoal = 10
	}
	remaining := max(0, weeklyGoal-stats.AppliedThisWeek)
	dailyTarget := max(1, (weeklyGoal+4)/5)
	primaryTitle := ""
	if len(prefs.Titles) > 0 {
		primaryTitle = prefs.Titles[0]
	}

	tasks := make([]SprintTask, 0, 6)
	if stats.UpcomingInterview > 0 {
		tasks = append(tasks, SprintTask{
			ID:          "prep-interview",
			Priority:    1,
			Category:    "prep",
			Title:       fmt.Sprintf("Prep for %d upcoming interview%s", stats.UpcomingInterview, pluralS(stats.UpcomingInterview)),
			Detail:      "Review your STAR stories, skill-prep questions, and company brief before the call.",
			Count:       stats.UpcomingInterview,
			ActionLabel: "Open Interviews",
			ActionPath:  "/jobs/pipeline/interviews",
		})
	}
	if followUpsCount > 0 {
		tasks = append(tasks, SprintTask{
			ID:          "clear-follow-ups",
			Priority:    1,
			Category:    "follow_up",
			Title:       fmt.Sprintf("Clear %d due follow-up%s & lead nudge%s", followUpsCount, pluralS(followUpsCount), pluralS(followUpsCount)),
			Detail:      "A polite 3-line check-in revives stalled applications and shows strong ownership.",
			Count:       followUpsCount,
			ActionLabel: "Open Follow-ups",
			ActionPath:  "/jobs/pipeline?followups=1",
		})
	}
	if stats.NeedsContactCount > 0 {
		tasks = append(tasks, SprintTask{
			ID:          "direct-hm-outreach",
			Priority:    1,
			Category:    "outreach",
			Title:       fmt.Sprintf("Message hiring managers on %d uncontacted role%s", stats.NeedsContactCount, pluralS(stats.NeedsContactCount)),
			Detail:      "Applications paired with a direct hiring-manager or recruiter DM convert 3-4x faster than portal-only applies.",
			Count:       stats.NeedsContactCount,
			ActionLabel: "Open Tracker",
			ActionPath:  "/jobs/pipeline?status=applied",
		})
	}
	tasks = append(tasks, SprintTask{
		ID:          "fresh-24h-apply",
		Priority:    2,
		Category:    "apply",
		Title:       fmt.Sprintf("Apply to %d fresh (<24h) role%s today", dailyTarget, pluralS(dailyTarget)),
		Detail:      fmt.Sprintf("%d of %d applied this week (%d left to hit weekly target). First-day applicants get reviewed before pools fill.", stats.AppliedThisWeek, weeklyGoal, remaining),
		Count:       max(0, dailyTarget-stats.AppliedToday),
		ActionLabel: "Browse <24h Roles",
		ActionPath:  "/jobs/search?postedWithinDays=1&sort=fresh",
		Completed:   stats.AppliedToday >= dailyTarget,
	})
	if stats.StaleSavedCount > 0 {
		tasks = append(tasks, SprintTask{
			ID:          "triage-saved-leads",
			Priority:    2,
			Category:    "triage",
			Title:       fmt.Sprintf("Apply or archive %d saved role%s older than 3 days", stats.StaleSavedCount, pluralS(stats.StaleSavedCount)),
			Detail:      "Saved jobs lose early-applicant momentum fast. Queue them for apply or clear them out.",
			Count:       stats.StaleSavedCount,
			ActionLabel: "Review Saved",
			ActionPath:  "/jobs/pipeline?status=saved",
		})
	}

	tracks := prefs.JobTypes
	if len(tracks) == 0 {
		tracks = []string{"full_time", "contract", "part_time"}
	}

	playbooks := []FastHirePlaybook{
		{
			ID:         "early-24h-sprint",
			Tag:        "Fastest",
			Title:      "First-24-Hour Early Applicant Sprint",
			WhyItWorks: "Recruiters review the first 25-40 qualified applicants first. Filtering to roles posted in the last 24 hours dramatically cuts ATS competition.",
			Steps: []string{
				"Filter Find Jobs to Past 24 hours + your active tracks.",
				"Apply to the top 3-5 roles immediately using your best-matched résumé variant.",
				"Set a 3-day follow-up reminder on every P1 role right as you apply.",
			},
			ActionLabel: "Open <24h Fresh Roles",
			ActionPath:  "/jobs/search?postedWithinDays=1&sort=fresh",
			JobTypes:    []string{"full_time", "contract", "part_time"},
		},
		{
			ID:         "contract-fast-lane",
			Tag:        "Contract",
			Title:      "Contract, W2 & C2C Fast-Lane",
			WhyItWorks: "Contract and contract-to-hire roles often close in 5-14 days with 1-2 interviews instead of 5-round full-time loops.",
			Steps: []string{
				"Target Contract + Temporary roles and set your target hourly rate ($/hr).",
				"Lead outreach with exact stack match, time-zone overlap, and immediate start date.",
				"Clip staffing recruiters into Network CRM as 'Staffing agency' to get repeat reqs.",
			},
			ActionLabel: "Search Contract & Gig",
			ActionPath:  "/jobs/search?employmentType=contract,temporary&sort=fresh",
			JobTypes:    []string{"contract", "temporary"},
		},
		{
			ID:         "part-time-fractional",
			Tag:        "Part-time",
			Title:      "Part-Time, Fractional & Consulting Runway",
			WhyItWorks: "Part-time and fractional roles build immediate income and recent production proof while your full-time loops progress.",
			Steps: []string{
				"Filter for Part-time and Fractional / Freelance roles.",
				"Pitch a concrete 15-25 hr/wk deliverable scope (shipping a feature, fixing reliability, or clearing backlog).",
				"Propose a 2-week paid trial milestone to remove hiring risk.",
			},
			ActionLabel: "Search Part-Time & Freelance",
			ActionPath:  "/jobs/search?employmentType=part_time,contract&sort=fresh",
			JobTypes:    []string{"part_time", "contract"},
		},
		{
			ID:         "linkedin-hiring-posts",
			Tag:        "Bypass ATS",
			Title:      "LinkedIn Hiring-Post Sniping + Companion Clip",
			WhyItWorks: "Hiring managers and founders frequently post openings in their LinkedIn feed days before—or instead of—an ATS portal.",
			Steps: []string{
				"Open the pre-built 24h LinkedIn hiring-post search for your top skills.",
				"Open Job Companion Side Panel to clip both the role AND the hiring manager into Network CRM.",
				"Reply with a 3-line pitch citing one concrete project you shipped in their exact stack.",
			},
			ActionLabel: "Search 24h Hiring Posts",
			ExternalURL: linkedInHiringPostsSearchURL(topSkills, primaryTitle),
			JobTypes:    []string{"full_time", "contract", "part_time"},
		},
		{
			ID:         "direct-email-blitz",
			Tag:        "High Yield",
			Title:      "Direct Email & Founder Inbox Blitz",
			WhyItWorks: "Roles with direct apply emails skip automated ATS filters and land straight in a human inbox.",
			Steps: []string{
				"Filter Find Jobs by Application Channel -> Apply by email.",
				"Send a concise email from your LinearBits Apply Inbox with your tailored résumé attached.",
				"Follow up in 4 business days inside the synced Follow-Up Queue.",
			},
			ActionLabel: "Find Email-Apply Roles",
			ActionPath:  "/jobs/search?applicationChannel=email&sort=fresh",
			JobTypes:    []string{"full_time", "contract", "part_time"},
		},
		{
			ID:         "warm-referral-multiplier",
			Tag:        "High Yield",
			Title:      "Warm Referral & Alumni Multiplier",
			WhyItWorks: "Referred candidates are interviewed at 4-5x the rate of cold portal applicants.",
			Steps: []string{
				"Open Network CRM to see companies you applied to with 0 contacts yet.",
				"Use each role's 'Land This Fast' Playbook to find alumni or team engineers.",
				"Send a brief, low-friction referral ask with the exact role link and 2 bullet highlights.",
			},
			ActionLabel: "Open Network CRM",
			ActionPath:  "/jobs/pipeline/network",
			JobTypes:    []string{"full_time", "contract"},
		},
	}

	return DailyBattlePlan{
		GeneratedAt:       now,
		WeeklyGoal:        weeklyGoal,
		AppliedThisWeek:   stats.AppliedThisWeek,
		AppliedToday:      stats.AppliedToday,
		Streak:            stats.Streak,
		Timezone:          "UTC",
		FollowUpsDueCount: followUpsCount,
		NeedsContactCount: stats.NeedsContactCount,
		StaleSavedCount:   stats.StaleSavedCount,
		ActiveTracks:      tracks,
		TopSkills:         topSkills,
		SprintTasks:       tasks,
		Playbooks:         playbooks,
	}
}

func pluralS(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

// planTimezone is the client's IANA zone for "today", or UTC when absent or unknown.
func planTimezone(r *http.Request) string {
	tz := strings.TrimSpace(r.URL.Query().Get("tz"))
	if tz == "" || len(tz) > 64 {
		return "UTC"
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return "UTC"
	}
	return tz
}

func (h *Handler) buildDailyPlanForProfile(ctx context.Context, profileID, displayName, tz string) (DailyBattlePlan, error) {
	now := time.Now().UTC()
	prefs, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		prefs = defaultApplyPreferences()
	}
	var stats dailyPlanStats
	if repo, ok := h.repo.(*Repository); ok && repo.db != nil {
		if loaded, serr := repo.queryDailyPlanStats(ctx, profileID, tz); serr == nil {
			stats = loaded
		}
	}
	loc, lerr := time.LoadLocation(tz)
	if lerr != nil {
		loc, tz = time.UTC, "UTC"
	}
	stats.Streak = applyStreak(stats.AppliedDays, now, loc)
	followUpsCount := 0
	if items, ferr := h.buildFollowUpQueueForProfile(ctx, profileID, displayName); ferr == nil {
		followUpsCount = len(items)
	}
	var topSkills []string
	if vault, verr := h.repo.GetApplicantProfile(ctx, profileID); verr == nil && vault != nil {
		if parsed, ok := readResumeEnrichmentMetadata(vault.Extra); ok && len(parsed.TopSkills) > 0 {
			limit := min(5, len(parsed.TopSkills))
			topSkills = parsed.TopSkills[:limit]
		}
	}
	plan := buildDailyBattlePlan(stats, followUpsCount, prefs, topSkills, now)
	plan.Timezone = tz
	return plan, nil
}

func (h *Handler) handleDailyBattlePlan(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	plan, err := h.buildDailyPlanForProfile(r.Context(), p.ID, p.DisplayName, planTimezone(r))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "daily plan failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, plan)
}

func (h *Handler) handleExtensionDailyBattlePlan(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	plan, err := h.buildDailyPlanForProfile(r.Context(), profileID, "", planTimezone(r))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "daily plan failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, plan)
}
