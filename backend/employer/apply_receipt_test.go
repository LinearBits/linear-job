package employer

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestApplyResultExposesOnlyCandidateSafeReceiptFields(t *testing.T) {
	now := time.Date(2026, 7, 28, 12, 0, 0, 0, time.UTC)
	body, err := json.Marshal(ApplyResult{
		Submission: CandidateSubmissionReceipt{
			ID:          "submission-1",
			SubmittedAt: now,
			UpdatedAt:   now,
		},
		Created: false,
	})
	if err != nil {
		t.Fatal(err)
	}
	payload := string(body)
	for _, required := range []string{`"id"`, `"submittedAt"`, `"updatedAt"`, `"created"`} {
		if !strings.Contains(payload, required) {
			t.Errorf("candidate receipt is missing %s: %s", required, payload)
		}
	}
	for _, forbidden := range []string{
		`"notes"`,
		`"events"`,
		`"assigneeProfileId"`,
		`"privateApplicationId"`,
		`"resumeSnapshot"`,
		`"contactSnapshot"`,
		`"answersSnapshot"`,
	} {
		if strings.Contains(payload, forbidden) {
			t.Errorf("candidate receipt leaked employer-only field %s: %s", forbidden, payload)
		}
	}
}
