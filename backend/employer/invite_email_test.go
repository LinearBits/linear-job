package employer

import (
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/mail"
)

func TestInvitationMailSaysWhoInvitedThemAndHowToJoin(t *testing.T) {
	data := invitationNotification(inviteEmailTarget{
		OrganizationName: "Northwind\r\nBcc: someone@example.test",
		InviterName:      "  Grace   Hopper ",
		Email:            "ada@northwind.example",
		Role:             RoleHiringManager,
	}, "https://linearbits.test/")
	if strings.ContainsAny(data.Title, "\r\n") {
		t.Fatalf("subject carries a line break: %q", data.Title)
	}
	if !strings.HasPrefix(data.Title, "Grace Hopper invited you to Northwind Bcc:") {
		t.Fatalf("title = %q", data.Title)
	}
	if data.ActionURL != "https://linearbits.test/jobs/employer" || data.ActionText != "Join the hiring team" {
		t.Fatalf("action = %q %q", data.ActionURL, data.ActionText)
	}
	if !strings.Contains(data.Message, "as a hiring manager") ||
		!strings.Contains(data.Message, "review candidates, add notes") {
		t.Fatalf("message = %q", data.Message)
	}
	if len(data.Steps) != 3 || !strings.Contains(data.Steps[1].Title, "ada@northwind.example") ||
		data.Steps[2].Title != "Accept the invitation" {
		t.Fatalf("steps = %+v", data.Steps)
	}
	html, err := mail.NewRenderer().Render(mail.TemplateNotification, data)
	if err != nil || !strings.Contains(html, "How to join") {
		t.Fatalf("render: err=%v", err)
	}
}

func TestInviteWaitsReadAsWords(t *testing.T) {
	for _, tc := range []struct {
		wait time.Duration
		want string
	}{
		{20 * time.Second, "in a minute"},
		{9*time.Minute + 10*time.Second, "in 10 minutes"},
		{50 * time.Minute, "in 50 minutes"},
		{61 * time.Minute, "in 2 hours"},
	} {
		if got := inText(tc.wait); got != tc.want {
			t.Errorf("inText(%s) = %q, want %q", tc.wait, got, tc.want)
		}
	}
	if got := agoText(30); got != "just now" {
		t.Errorf("agoText(30s) = %q", got)
	}
	if got := agoText(150); got != "2 minutes ago" {
		t.Errorf("agoText(150s) = %q", got)
	}
}
