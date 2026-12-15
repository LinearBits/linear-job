package jobs

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestBoardTypeAndHourlyFilters(t *testing.T) {
	emp, ok := parseEmploymentTypeList("contract, part_time", "contract")
	if !ok || emp != "contract,part_time" {
		t.Fatalf("parseEmploymentTypeList = %q, %v", emp, ok)
	}
	if _, ok := parseEmploymentTypeList("bogus", ""); ok {
		t.Fatalf("expected bogus employmentType to fail")
	}

	cts, ok := parseContractTypeList("w2,c2c", "contract_to_hire")
	if !ok || len(cts) != 3 || cts[0] != "w2" || cts[1] != "c2c" || cts[2] != "contract_to_hire" {
		t.Fatalf("parseContractTypeList = %v, %v", cts, ok)
	}
	if _, ok := parseContractTypeList("invalid", ""); ok {
		t.Fatalf("expected invalid contractType to fail")
	}

	minSal, maxSal := applyHourlyBounds(75, 110, "hour")
	if minSal != 75*2080 || maxSal != 110*2080 {
		t.Fatalf("applyHourlyBounds = %d, %d", minSal, maxSal)
	}

	raw := json.RawMessage(`{"employmentTypes":["contract","part_time"],"contractTypes":["w2","1099"],"payPeriod":"hour","salaryMin":80}`)
	_, sf, err := normalizeSavedFilter(raw)
	if err != nil {
		t.Fatalf("normalizeSavedFilter err = %v", err)
	}
	jf := sf.toJobFilter("", 0, 20)
	if jf.EmploymentType != "contract,part_time" || len(jf.ContractTypes) != 2 || jf.SalaryMin != 80*2080 {
		t.Fatalf("toJobFilter unexpected: emp=%q cts=%v min=%d", jf.EmploymentType, jf.ContractTypes, jf.SalaryMin)
	}
}

func TestApplyLeadPatchPayload(t *testing.T) {
	raw := `{
		"priority": "high",
		"contractType": "c2c",
		"workMode": "remote",
		"compMin": 95,
		"compMax": 120,
		"compCurrency": "usd",
		"compUnit": "hour",
		"leadSource": "staffing_agency",
		"tags": ["fast-lane", "Go", "go"],
		"followUpAt": "2026-12-20",
		"nextAction": "Ping recruiter with rate"
	}`
	var patch applicationLeadPatchPayload
	if err := json.Unmarshal([]byte(raw), &patch); err != nil {
		t.Fatalf("unmarshal patch: %v", err)
	}
	var upd ApplicationUpdate
	if msg := applyLeadPatchPayload(&upd, patch); msg != "" {
		t.Fatalf("applyLeadPatchPayload unexpected err: %s", msg)
	}
	if upd.Priority == nil || *upd.Priority != "high" {
		t.Fatalf("expected priority=high, got %v", upd.Priority)
	}
	if upd.ContractType == nil || *upd.ContractType != "c2c" {
		t.Fatalf("expected contractType=c2c, got %v", upd.ContractType)
	}
	if upd.CompMin == nil || *upd.CompMin != 95 || upd.CompMax == nil || *upd.CompMax != 120 {
		t.Fatalf("expected comp 95-120, got %v-%v", upd.CompMin, upd.CompMax)
	}
	if len(upd.Tags) != 2 {
		t.Fatalf("expected deduplicated 2 tags, got %v", upd.Tags)
	}
	if !upd.SetNextFollowUpAt || upd.NextFollowUpAt == nil {
		t.Fatalf("expected nextFollowUpAt set from followUpAt alias")
	}

	bad := applicationLeadPatchPayload{Priority: strPtr("urgent")}
	if msg := applyLeadPatchPayload(&ApplicationUpdate{}, bad); msg == "" {
		t.Fatalf("expected invalid priority to be rejected")
	}
}

func TestUnifiedFollowUpQueueAndSnooze(t *testing.T) {
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	duePast := now.Add(-6 * time.Hour)
	snoozedFuture := now.Add(48 * time.Hour)
	applied4d := now.Add(-4 * 24 * time.Hour)
	saved5d := now.Add(-5 * 24 * time.Hour)

	appRows := []followUpCandidateRow{
		{
			AppID: "app-reminder", Title: "Staff Engineer", Company: "Stripe", Status: "applied",
			LeadPriority: "high", NextFollowUpAt: &duePast, NextAction: "Send GitHub case study",
		},
		{
			AppID: "app-snoozed", Title: "Snoozed Role", Company: "QuietCo", Status: "applied",
			AppliedAt: &applied4d, ActivityAt: applied4d, SnoozedUntil: &snoozedFuture,
		},
		{
			AppID: "app-contract-fast", Title: "Go Contractor", Company: "FastCo", Status: "applied",
			EmploymentType: "contract", ContractType: "w2", AppliedAt: &applied4d, ActivityAt: applied4d,
		},
		{
			AppID: "app-saved-stale", Title: "Part-Time Advisor", Company: "FlexCo", Status: "saved",
			EmploymentType: "part_time", ActivityAt: saved5d,
		},
	}
	contactRows := []followUpContactRow{
		{
			ContactID: "contact-1", FullName: "Jane Recruiter", CompanyName: "Apex Staffing",
			Relationship: "staffing_agency", Email: "jane@apex.example", DueAt: duePast,
			Summary: "Check in on W2 rate",
		},
	}

	items := buildUnifiedFollowUpQueue(appRows, contactRows, "Ahmed", now)
	if len(items) != 4 {
		t.Fatalf("expected 4 follow-up items (snoozed excluded), got %d: %+v", len(items), items)
	}
	seenKinds := map[string]bool{}
	for _, it := range items {
		seenKinds[it.CadenceKind] = true
		if it.ApplicationID == "app-snoozed" {
			t.Fatalf("snoozed application should have been excluded")
		}
	}
	for _, want := range []string{"explicit_reminder", "applied_fast_checkin_3d", "saved_lead_unapplied", "contact_follow_up"} {
		if !seenKinds[want] {
			t.Fatalf("missing expected cadenceKind %q in %v", want, seenKinds)
		}
	}
}

func TestDailyBattlePlanAndRolePlaybook(t *testing.T) {
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	prefs := defaultApplyPreferences()
	prefs.WeeklyGoal = 12
	prefs.JobTypes = []string{"full_time", "contract"}
	stats := dailyPlanStats{
		AppliedThisWeek:   5,
		AppliedToday:      1,
		NeedsContactCount: 4,
		StaleSavedCount:   3,
		UpcomingInterview: 1,
	}
	plan := buildDailyBattlePlan(stats, 3, prefs, []string{"Go", "TypeScript"}, now)
	if plan.WeeklyGoal != 12 || plan.AppliedThisWeek != 5 {
		t.Fatalf("unexpected weekly goal progress: %+v", plan)
	}
	if len(plan.SprintTasks) < 3 {
		t.Fatalf("expected prioritized sprint tasks, got %d", len(plan.SprintTasks))
	}
	if len(plan.Playbooks) < 4 {
		t.Fatalf("expected fast-hire playbooks, got %d", len(plan.Playbooks))
	}

	posted6h := now.Add(-6 * time.Hour)
	pb := buildRoleFastTrackPlaybook(
		rolePlaybookRequest{
			Title:          "Senior Backend Go Contractor",
			Company:        "Acme Corp",
			EmploymentType: "contract",
			ContractType:   "w2",
			Status:         "saved",
		},
		"email",
		&posted6h,
		"Ahmed",
		"Staff Engineer",
		"https://github.com/example",
		[]string{"Go", "PostgreSQL"},
		[]string{"Go", "PostgreSQL"},
		[]string{"Kafka"},
		[]WarmContactMatch{{ContactID: "c1", FullName: "Sam Lee", Relationship: "recruiter"}},
		now,
	)
	if pb.SpeedScore < 90 || pb.SpeedVerdict != "fast_lane" {
		t.Fatalf("expected fast_lane score >=90, got %d (%s)", pb.SpeedScore, pb.SpeedVerdict)
	}
	if len(pb.PeopleLinks) < 5 || pb.PeopleLinks[0].ID != "staffing-recruiter" {
		t.Fatalf("expected staffing-recruiter first for contract role, got %+v", pb.PeopleLinks)
	}
	if len(pb.Scripts) < 4 || pb.Scripts[0].ID != "contract-fast-pitch" || !strings.Contains(pb.Scripts[0].Body, "W2 contract") {
		t.Fatalf("expected contract fast pitch script, got %+v", pb.Scripts)
	}
}

func TestPipelineVelocityDiagnostics(t *testing.T) {
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	d3 := now.Add(-3 * 24 * time.Hour)
	d5 := now.Add(-5 * 24 * time.Hour)
	apps := []velocityAppRow{
		{ID: "1", Company: "A", Status: "interviewing", AppliedAt: &d5, StageEnteredAt: d3, EmploymentType: "contract", LeadSource: "referral", HasOutreach: true},
		{ID: "2", Company: "B", Status: "applied", AppliedAt: &d5, StageEnteredAt: d5, EmploymentType: "full_time", LeadSource: "job_board", HasOutreach: false},
		{ID: "3", Company: "C", Status: "applied", AppliedAt: &d5, StageEnteredAt: d5, EmploymentType: "full_time", LeadSource: "job_board", HasOutreach: false},
		{ID: "4", Company: "D", Status: "applied", AppliedAt: &d5, StageEnteredAt: d5, EmploymentType: "full_time", LeadSource: "job_board", HasOutreach: false},
		{ID: "5", Company: "E", Status: "contract_eval", AppliedAt: &d5, StageEnteredAt: d5, EmploymentType: "contract", LeadSource: "staffing_agency", HasOutreach: true},
	}
	// Normalize valid status on row 5
	apps[4].Status = "interviewing"
	report := computePipelineVelocityReport(apps, nil, 90, now)
	if len(report.JobTypeConversion) < 2 {
		t.Fatalf("expected job type breakdown, got %+v", report.JobTypeConversion)
	}
	if len(report.LeadSourceConversion) < 2 {
		t.Fatalf("expected lead source breakdown, got %+v", report.LeadSourceConversion)
	}
	if len(report.DiagnosticTips) == 0 {
		t.Fatalf("expected actionable diagnostic tips, got none")
	}
}

func TestExtractExtensionLeadMetadata(t *testing.T) {
	det := json.RawMessage(`{
		"employmentType": "CONTRACTOR",
		"insights": {
			"employmentTypes": ["Contract"],
			"workplaceType": "Remote",
			"contractType": "w2",
			"salary": {"min": 85, "max": 105, "currency": "USD", "unit": "hour"}
		}
	}`)
	emp, ct, wm, cmin, cmax, cur, unit := extractExtensionLeadMetadata("Senior Go Consultant", "6 month W2 contract", det)
	if emp != "contract" || ct != "w2" || wm != "remote" {
		t.Fatalf("got emp=%q ct=%q wm=%q", emp, ct, wm)
	}
	if cmin == nil || *cmin != 85 || cmax == nil || *cmax != 105 || cur != "USD" || unit != "hour" {
		t.Fatalf("unexpected comp: %v-%v %s/%s", cmin, cmax, cur, unit)
	}
}
