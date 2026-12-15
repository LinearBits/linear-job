package jobs

import "testing"

func TestInboundApplicationMatchRequiresUniqueRoleAndCompany(t *testing.T) {
	apps := []Application{
		{ID: "backend", JobTitle: "Backend Engineer", JobCompany: "Acme"},
		{ID: "frontend", JobTitle: "Frontend Engineer", JobCompany: "Acme"},
		{ID: "cpp", JobTitle: "C++ Engineer", JobCompany: "Other Corp"},
	}
	for _, tc := range []struct{ subject, body, want string }{
		{"Your application at Acme", "We received your application for Backend Engineer.", "backend"},
		{"ACME: Backend-Engineer", "Thank you for applying.", "backend"},
		{"Your application", "Thanks for applying as a Backend Engineer.", ""},
		{"Application at Acme", "We received your application.", ""},
		{"Roles at Acme", "Backend Engineer and Frontend Engineer", ""},
		{"Application at NotAcme", "Backend Engineer", ""},
		{"Application at Other Corp", "C# Engineer", ""},
	} {
		got := applicationForMail(apps, tc.subject, tc.body)
		id := ""
		if got != nil {
			id = got.ID
		}
		if id != tc.want {
			t.Errorf("%q / %q matched %q, want %q", tc.subject, tc.body, id, tc.want)
		}
	}
	duplicate := append(apps, Application{ID: "duplicate", JobTitle: "Backend Engineer", JobCompany: "Acme"})
	if got := applicationForMail(duplicate, "Backend Engineer at Acme", ""); got != nil {
		t.Fatalf("ambiguous applications matched %q", got.ID)
	}
}
