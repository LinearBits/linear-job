package jobs

import (
	"testing"
	"time"
)

func TestAIApplyProfileHold(t *testing.T) {
	now := time.Date(2026, 11, 16, 12, 0, 0, 0, time.UTC)
	cfg := defaultAIApplyPacing()
	auto := cfg.limitsFor("auto")

	usage := newAIApplyUsage()
	if hold := usage.profileHold(auto, "auto", 0, now); hold != nil {
		t.Fatalf("empty usage held: %+v", hold)
	}

	usage.add("auto", now.Add(-30*time.Second), now)
	if hold := usage.profileHold(auto, "auto", 0, now); hold == nil || hold.Reason != aiHoldGap || !hold.Until.Equal(now.Add(60*time.Second)) {
		t.Fatalf("gap hold = %+v", hold)
	}

	usage = newAIApplyUsage()
	for i := range auto.HourlyMax {
		usage.add("auto", now.Add(-time.Duration(50-i)*time.Minute), now)
	}
	if hold := usage.profileHold(auto, "auto", 0, now); hold == nil || hold.Reason != aiHoldHourly || !hold.Until.Equal(now.Add(10*time.Minute)) {
		t.Fatalf("hourly hold = %+v", hold)
	}
	// Another origin keeps its own budget but the personal limit spans all.
	if hold := usage.profileHold(cfg.limitsFor("manual"), "manual", 0, now); hold != nil {
		t.Fatalf("manual held by auto usage: %+v", hold)
	}
	if hold := usage.profileHold(cfg.limitsFor("manual"), "manual", auto.HourlyMax, now); hold == nil || hold.Reason != aiHoldPersonalDaily {
		t.Fatalf("personal hold = %+v", hold)
	}

	usage = newAIApplyUsage()
	oldest := now.Add(-20 * time.Hour)
	for i := range auto.DailyMax {
		usage.add("auto", oldest.Add(time.Duration(i)*10*time.Minute), now)
	}
	usage.add("auto", now.Add(-25*time.Hour), now) // outside the window
	if hold := usage.profileHold(auto, "auto", 0, now); hold == nil || hold.Reason != aiHoldDaily || !hold.Until.Equal(oldest.Add(24*time.Hour)) {
		t.Fatalf("daily hold = %+v", hold)
	}

	paused := auto
	paused.DailyMax = 0
	if hold := newAIApplyUsage().profileHold(paused, "auto", 0, now); hold == nil || hold.Reason != aiHoldModePaused {
		t.Fatalf("paused hold = %+v", hold)
	}
}

func TestAIApplyCooldownDoubles(t *testing.T) {
	p := defaultAIApplyPacing().Site
	for strikes, want := range map[int]int{0: 60, 1: 60, 2: 120, 3: 240, 5: 960, 6: 1440, 12: 1440} {
		if got := cooldownMinutes(p, strikes); got != want {
			t.Errorf("cooldownMinutes(%d) = %d, want %d", strikes, got, want)
		}
	}
	for _, reason := range []string{"captcha", "rate-limited", "blocked"} {
		if !siteStrikeReason(reason) {
			t.Errorf("%s should strike the site", reason)
		}
	}
	if siteStrikeReason("consent") {
		t.Error("consent should not strike the site")
	}
}

func TestAIApplyPacingViewAndValidation(t *testing.T) {
	now := time.Now()
	cfg := defaultAIApplyPacing()
	v := pacingView(cfg, AIApplySettings{Mode: "hybrid", DailyLimit: 10}, newAIApplyUsage(), now)
	if v.DailyLimit != 10 || v.MaxDailyLimit != 50 || v.Limits.DailyMax != 35 || v.NextStartAt != nil {
		t.Fatalf("view = %+v", v)
	}
	v = pacingView(cfg, AIApplySettings{Mode: "auto", DailyLimit: 400}, newAIApplyUsage(), now)
	if v.DailyLimit != 25 {
		t.Fatalf("personal limit above the mode cap should not raise it: %+v", v)
	}
	if err := validateAIApplyPacing(cfg); err != nil {
		t.Fatalf("defaults invalid: %v", err)
	}
	bad := defaultAIApplyPacing()
	bad.Site.MaxCooldownMins = 10
	if err := validateAIApplyPacing(bad); err == nil {
		t.Fatal("max cooldown below base cooldown accepted")
	}
	delete(bad.Modes, "auto")
	if err := validateAIApplyPacing(bad); err == nil {
		t.Fatal("missing mode accepted")
	}
}
