package jobs

import (
	"strings"
	"testing"
)

func TestSavedSearchWebhookFormatMatchesChatHosts(t *testing.T) {
	for url, want := range map[string]string{
		"https://hooks.slack.com/services/T/B/x":       "slack",
		"https://discord.com/api/webhooks/1/abc":       "discord",
		"https://discordapp.com/api/webhooks/1/abc":    "discord",
		"https://automation.example.test/hooks/alerts": "json",
		// Host-based: versioned Discord paths and mixed-case hosts are chat
		// hosts; a relay that only names one in its path or query is not.
		"https://discord.com/api/v10/webhooks/1/abc":                          "discord",
		"https://ptb.discord.com/api/webhooks/1/abc":                          "discord",
		"https://HOOKS.SLACK.COM/services/T/B/x":                              "slack",
		"https://relay.example.test/hooks.slack.com/services/T/B/x":           "json",
		"https://relay.example.test/in?to=https://discord.com/api/webhooks/1": "json",
		"https://notdiscord.com/api/webhooks/1/abc":                           "json",
		"https://discord.com/channels/1/2":                                    "json",
	} {
		if got := savedSearchWebhookFormat(url); got != want {
			t.Errorf("savedSearchWebhookFormat(%q) = %q, want %q", url, got, want)
		}
	}
}

func TestSavedSearchWebhookTestPayloadReportsTheFullMatchCount(t *testing.T) {
	jobs := []JobSummary{{Title: "Go Engineer", CompanyName: "Acme"}}
	slack := buildSavedSearchWebhookTestPayload(SavedSearch{Name: "Go"}, jobs, 300, "slack")
	if text, _ := slack["text"].(string); !strings.Contains(text, "(300 matching active roles)") {
		t.Fatalf("slack text = %q", text)
	}
	if generic := buildSavedSearchWebhookTestPayload(SavedSearch{Name: "Go"}, jobs, 300, "json"); generic["count"] != int64(300) {
		t.Fatalf("json count = %#v", generic["count"])
	}
}
