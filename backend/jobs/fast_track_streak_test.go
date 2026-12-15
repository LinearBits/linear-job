package jobs

import (
	"net/http"
	"testing"
	"time"
)

func TestApplyStreakCountsConsecutiveLocalDays(t *testing.T) {
	t.Parallel()
	chicago, err := time.LoadLocation("America/Chicago")
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 15, 3, 0, 0, 0, time.UTC)
	day := func(d int) time.Time { return time.Date(2026, 12, d, 0, 0, 0, 0, time.UTC) }
	for _, tc := range []struct {
		name string
		days []time.Time
		loc  *time.Location
		want int
	}{
		{"none", nil, time.UTC, 0},
		{"today only", []time.Time{day(15)}, time.UTC, 1},
		{"ends today", []time.Time{day(15), day(14), day(13)}, time.UTC, 3},
		{"ends yesterday", []time.Time{day(14), day(13)}, time.UTC, 2},
		{"gap after today", []time.Time{day(15), day(13), day(12)}, time.UTC, 1},
		{"lapsed", []time.Time{day(13), day(12)}, time.UTC, 0},
		{"local today is the 14th", []time.Time{day(14), day(13)}, chicago, 2},
		{"a later date than local today is ignored", []time.Time{day(15)}, chicago, 0},
		{"later date then a run", []time.Time{day(15), day(14), day(13)}, chicago, 2},
		{"crosses a month", []time.Time{day(15), day(14), day(13), day(12), day(11), day(10), day(9), day(8), day(7), day(6), day(5), day(4), day(3), day(2), day(1), time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)}, time.UTC, 16},
	} {
		if got := applyStreak(tc.days, now, tc.loc); got != tc.want {
			t.Errorf("%s: streak = %d, want %d", tc.name, got, tc.want)
		}
	}
}

func TestDailyPlanReportsTodayCountsStreakAndZone(t *testing.T) {
	t.Parallel()
	prefs := defaultApplyPreferences()
	prefs.WeeklyGoal = 7
	plan := buildDailyBattlePlan(dailyPlanStats{AppliedThisWeek: 4, AppliedToday: 2, Streak: 3}, 0, prefs, nil, time.Now())
	if plan.Streak != 3 || plan.AppliedToday != 2 || plan.AppliedThisWeek != 4 || plan.WeeklyGoal != 7 {
		t.Fatalf("plan = %+v", plan)
	}
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()})
	for _, tc := range []struct{ query, zone string }{
		{"", "UTC"},
		{"?tz=America/Chicago", "America/Chicago"},
		{"?tz=Not/AZone", "UTC"},
	} {
		res := serve(mux, bearerRequest(http.MethodGet, "/api/extension/v1/daily-plan"+tc.query, ""))
		if res.Code != http.StatusOK {
			t.Fatalf("daily-plan%s = %d: %s", tc.query, res.Code, res.Body.String())
		}
		body := decodeJSONAs[map[string]any](t, res)
		for _, field := range []string{"streak", "appliedToday", "appliedThisWeek", "weeklyGoal"} {
			if _, ok := body[field].(float64); !ok {
				t.Fatalf("daily-plan%s lacks numeric %q: %v", tc.query, field, body)
			}
		}
		if body["timezone"] != tc.zone {
			t.Fatalf("daily-plan%s timezone = %v, want %s", tc.query, body["timezone"], tc.zone)
		}
	}
}
