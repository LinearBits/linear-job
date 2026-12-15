package jobs

import "testing"

func TestComputeKitReadiness(t *testing.T) {
	yes := true
	variant := "v1"
	cover := "c1"

	fullVault := &ApplicantProfile{FullName: "Ada Lovelace", Email: "ada@x.io", Phone: "+1", WorkAuthorized: &yes}
	fullAnswers := []Answer{{IsDefault: true}}

	t.Run("complete kit is 100%", func(t *testing.T) {
		app := &Application{ResumeVariantID: &variant, CoverLetterID: &cover}
		r := computeKitReadiness(app, fullVault, fullAnswers, true)
		if r.Percent != 100 {
			t.Errorf("percent = %d, want 100 (%+v)", r.Percent, r.Items)
		}
		if !r.Complete() || len(r.MissingLabels()) != 0 {
			t.Errorf("complete readiness = %+v", r)
		}
	})

	t.Run("empty kit reports each gap as missing", func(t *testing.T) {
		app := &Application{}
		r := computeKitReadiness(app, nil, nil, false)
		if r.Percent != 0 {
			t.Errorf("percent = %d, want 0", r.Percent)
		}
		if r.Total != 5 {
			t.Errorf("total items = %d, want 5", r.Total)
		}
		for _, it := range r.Items {
			if it.Status != "missing" {
				t.Errorf("item %s = %s, want missing", it.Key, it.Status)
			}
		}
		if r.Complete() || len(r.MissingLabels()) != 5 {
			t.Errorf("empty readiness should block with five gaps: %+v", r)
		}
	})

	t.Run("partial kit is proportional and item-accurate", func(t *testing.T) {
		// identity + résumé ready; cover letter, answers, work-auth missing.
		app := &Application{}
		vault := &ApplicantProfile{FullName: "A", Email: "a@x.io", Phone: "1"}
		r := computeKitReadiness(app, vault, nil, true)
		if r.Ready != 2 || r.Total != 5 || r.Percent != 40 {
			t.Errorf("ready=%d total=%d percent=%d, want 2/5/40", r.Ready, r.Total, r.Percent)
		}
		byKey := map[string]string{}
		for _, it := range r.Items {
			byKey[it.Key] = it.Status
		}
		if byKey["identity"] != "ready" || byKey["resume"] != "ready" {
			t.Errorf("identity/resume should be ready: %v", byKey)
		}
		if byKey["coverLetter"] != "missing" || byKey["workAuth"] != "missing" {
			t.Errorf("coverLetter/workAuth should be missing: %v", byKey)
		}
	})
}
