package jobs

import (
	"encoding/json"
	"testing"
)

func TestPastEmployerAnswerOnlySaysYesFromTheResume(t *testing.T) {
	resume := json.RawMessage(`{"experience":[{"company":"Northwind Payments, Inc."},{"company":"Contoso"}]}`)
	for _, tc := range []struct {
		label, company, want string
	}{
		{"Have you previously worked for Northwind Payments?", "Northwind Payments", "Yes"},
		{"Have you ever been employed by Northwind Payments (or any of its subsidiaries)? *", "Northwind Payments Inc", "Yes"},
		{"Have you been previously employed by us?", "Contoso", "Yes"},
		{"Have you worked here before?", "Contoso", "Yes"},
		{"Are you a current or former employee of Contoso?", "Contoso LLC", "Yes"},
		// The résumé may leave a job out, so a missing employer is never a "No".
		{"Have you previously worked for Acme?", "Acme", ""},
		// Another employer, or more than one question in the label.
		{"Have you previously worked for Contoso?", "Acme", ""},
		{"Have you previously worked for Initech?", "Contoso", ""},
		{"Have you worked for Contoso or are you related to an employee?", "Contoso", ""},
		{"Have you never worked for Contoso?", "Contoso", ""},
		{"Are you a former employee of Contoso?", "Contoso", ""},
		{"Have you worked for Contoso Labs before?", "Contoso Labs", ""},
		{"Have you worked on email address validation?", "Contoso", ""},
		{"Have you worked here before?", "", ""},
	} {
		got, ok := pastEmployerAnswer(aiQuestion{Label: tc.label, Options: []string{"Yes", "No"}}, tc.company, resume)
		if got != tc.want || ok != (tc.want != "") {
			t.Errorf("%q at %q = %q, %v; want %q", tc.label, tc.company, got, ok, tc.want)
		}
	}
	if got, ok := pastEmployerAnswer(aiQuestion{Label: "Have you worked here before?"}, "Contoso", nil); ok {
		t.Errorf("without a résumé = %q", got)
	}
}
