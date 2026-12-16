package jobs

import (
	"context"
	"encoding/json"
	"testing"
)

func TestNormalizeSavedFilterKeepsEligibilityFields(t *testing.T) {
	raw, f, err := normalizeSavedFilter(json.RawMessage(`{"sponsorship":"not_false","excludeClearance":true,"excludeCitizenship":true,"eligibleOnly":false,"payTransparency":"disclosed"}`))
	if err != nil {
		t.Fatal(err)
	}
	if f.Sponsorship != sponsorshipNotFalse || f.ExcludeClearance == nil || !*f.ExcludeClearance || f.ExcludeCitizenship == nil || !*f.ExcludeCitizenship || f.EligibleOnly == nil || *f.EligibleOnly || f.PayTransparency != payTransparencyDisclosed {
		t.Fatalf("filter = %+v", f)
	}
	jfOff := savedFilter{ExcludeCitizenship: boolRef(false)}.toJobFilter("", 0, 10)
	if jfOff.ExcludeCitizenship {
		t.Fatalf("explicit false toJobFilter should stay false: %+v", jfOff)
	}
	jfOn := savedFilter{ExcludeCitizenship: boolRef(true)}.toJobFilter("", 0, 10)
	if !jfOn.ExcludeCitizenship {
		t.Fatalf("explicit true toJobFilter should be true: %+v", jfOn)
	}
	var round savedFilter
	if err := json.Unmarshal(raw, &round); err != nil || round.Sponsorship != sponsorshipNotFalse || round.EligibleOnly == nil {
		t.Fatalf("stored filter = %s, err = %v", raw, err)
	}
	_, f, _ = normalizeSavedFilter(json.RawMessage(`{"sponsorship":"maybe","payTransparency":"hidden"}`))
	if f.Sponsorship != "" || f.PayTransparency != "" {
		t.Fatalf("bad values kept: %+v", f)
	}
}

func TestSavedSearchFilterOnlyListsApplyableRoles(t *testing.T) {
	jf := savedFilter{PayTransparency: payTransparencyDisclosed}.toJobFilter(testResumeID, 70, 50)
	if !jf.ApplyableOnly || !jf.PayDisclosed {
		t.Fatalf("filter = %+v", jf)
	}
}

func TestSavedSearchJobFilterAppliesVaultUnlessOptedOut(t *testing.T) {
	store := newEligibilityBoardStore()
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	jf := h.savedSearchJobFilter(context.Background(), testProfileID, savedFilter{}, "", 0, 50)
	if jf.Sponsorship != sponsorshipNotFalse || !jf.ExcludeClearance || !jf.ApplyableOnly {
		t.Fatalf("vault default = %+v", jf)
	}
	off := false
	jf = h.savedSearchJobFilter(context.Background(), testProfileID, savedFilter{EligibleOnly: &off}, "", 0, 50)
	if jf.Sponsorship != "" || jf.ExcludeClearance {
		t.Fatalf("opted out = %+v", jf)
	}
	jf = h.savedSearchJobFilter(context.Background(), testProfileID, savedFilter{Sponsorship: "true"}, "", 0, 50)
	if jf.Sponsorship != "true" || !jf.ExcludeClearance {
		t.Fatalf("explicit sponsorship = %+v", jf)
	}
}

// A saved search keeps the board's explicit off values over the vault.
func TestSavedSearchKeepsExplicitOffValues(t *testing.T) {
	_, f, err := normalizeSavedFilter(json.RawMessage(`{"sponsorship":"any","excludeClearance":false}`))
	if err != nil || f.Sponsorship != sponsorshipAny || f.ExcludeClearance == nil || *f.ExcludeClearance {
		t.Fatalf("normalized = %+v, err = %v", f, err)
	}
	h := newTestHandler(newEligibilityBoardStore(), nil, nil, nil, nil, nil)
	jf := h.savedSearchJobFilter(context.Background(), testProfileID, f, "", 0, 50)
	if jf.Sponsorship != "" || jf.ExcludeClearance || len(jf.SponsorshipOKCountries) != 0 {
		t.Fatalf("explicit off = %+v", jf)
	}
	if jf := f.toJobFilter("", 0, 50); jf.Sponsorship != "" {
		t.Fatalf("toJobFilter sponsorship = %q", jf.Sponsorship)
	}
}

func TestSavedSearchAlertsScanApplyableEligibleRoles(t *testing.T) {
	store := newEligibilityBoardStore()
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	ss := SavedSearch{ID: "ss-1", ProfileID: testProfileID, Filter: json.RawMessage(`{"q":"go"}`)}
	if _, _, err := h.savedSearchCandidates(context.Background(), ss); err != nil {
		t.Fatal(err)
	}
	if len(store.listed) == 0 {
		t.Fatal("no scan")
	}
	for _, f := range store.listed {
		if !f.ApplyableOnly || f.Sponsorship != sponsorshipNotFalse || !f.ExcludeClearance {
			t.Fatalf("alert scan filter = %+v", f)
		}
	}
}

func TestApplyCandidatesScanOnlyEligibleRoles(t *testing.T) {
	store := newEligibilityBoardStore()
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	if _, _, err := h.listApplyCandidates(context.Background(), testResumeID, testProfileID, "", ApplyPreferences{}, nil); err != nil {
		t.Fatal(err)
	}
	if len(store.listed) == 0 {
		t.Fatal("no candidate scan")
	}
	for _, f := range store.listed {
		if f.Sponsorship != sponsorshipNotFalse || !f.ExcludeClearance || len(f.SponsorshipOKCountries) != 1 {
			t.Fatalf("candidate scan filter = %+v", f)
		}
	}
}
