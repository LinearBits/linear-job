package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestPluralSuffixes(t *testing.T) {
	if got := fmt.Sprintf("%d application%s", 3, pluralSuffix(3)); got != "3 applications" {
		t.Fatalf("got %q", got)
	}
	if got := fmt.Sprintf("%d message%s", 1, pluralSuffix(1)); got != "1 message" {
		t.Fatalf("got %q", got)
	}
	if got := fmt.Sprintf("%d match%s", 2, pluralSuffixES(2)); got != "2 matches" {
		t.Fatalf("got %q", got)
	}
}

// A failed Telegram request must not carry the bot token (it is in the URL)
// into logs and error reports.
func TestTelegramErrorsNeverQuoteTheBotToken(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	base := "http://" + listener.Addr().String()
	_ = listener.Close() // nothing listens: the request fails to connect
	bot := &telegramBot{base: base, token: "123456:SECRET-TOKEN", client: &http.Client{Timeout: time.Second}}
	err = bot.call(context.Background(), "sendMessage", map[string]any{"chat_id": 1})
	if err == nil {
		t.Fatal("expected a connection error")
	}
	if strings.Contains(err.Error(), "SECRET-TOKEN") || strings.Contains(err.Error(), "/bot") {
		t.Fatalf("error leaks the bot URL: %v", err)
	}
}

func TestConnectorAllowedRefusesSuspendedAndGuests(t *testing.T) {
	ctx := context.Background()
	h := &Handler{}
	if h.connectorAllowed(ctx, &profile.Profile{ID: "p", AccountStatus: "suspended"}) {
		t.Error("suspended account allowed")
	}
	if h.connectorAllowed(ctx, &profile.Profile{ID: "p", IsAnonymous: true}) {
		t.Error("guest allowed")
	}
	if !h.connectorAllowed(ctx, &profile.Profile{ID: "p"}) {
		t.Error("member refused with no audience rule")
	}
	h.SetConnectorAudience(func(context.Context, *profile.Profile) bool { return false })
	if h.connectorAllowed(ctx, &profile.Profile{ID: "p"}) {
		t.Error("audience rule ignored")
	}
}

func TestConnectorRoutesAreTheUnauthenticatedOnes(t *testing.T) {
	for _, pattern := range []string{routeMCP, routeOAuthToken, routeTelegramWebhook, routeAuthorizationServer} {
		if !IsConnectorRoute(pattern) {
			t.Errorf("%q not a connector route", pattern)
		}
	}
	for _, pattern := range []string{"POST /api/jobs/oauth/authorize", "GET /api/jobs/connected-apps", "POST /api/jobs/telegram/link-code"} {
		if IsConnectorRoute(pattern) {
			t.Errorf("%q must keep the session guard", pattern)
		}
	}
}

func TestStoredLocationPrefsCapsThePlaces(t *testing.T) {
	prefs := make([]LocationPref, 15)
	for i := range prefs {
		prefs[i] = LocationPref{Name: fmt.Sprintf("City %d", i)}
	}
	if got := storedLocationPrefs(ApplyPreferences{LocationPrefs: prefs}); len(got) != maxLocationPrefs {
		t.Fatalf("stored %d places, want %d", len(got), maxLocationPrefs)
	}
	if got := storedLocationPrefs(ApplyPreferences{}); got == nil || len(got) != 0 {
		t.Fatalf("empty prefs = %#v", got)
	}
}

func TestCountryListedAcceptsUS(t *testing.T) {
	if !countryListed([]string{"US"}, "united states") {
		t.Fatal(`"US" did not list the United States`)
	}
	if !countryListed([]string{"Canada", "America"}, "united states") {
		t.Fatal(`"America" did not list the United States`)
	}
}

// The web panel resends the extra object it loaded; the extension's newer
// active-résumé choice must survive that save.
func TestKeepExtensionExtraPrefersTheStoredChoice(t *testing.T) {
	stored := &ApplicantProfile{Extra: json.RawMessage(`{"activeResumeId":"new","note":"x"}`)}
	body := &ApplicantProfile{Extra: json.RawMessage(`{"activeResumeId":"old","activeResumeVariantId":"v-old","note":"y"}`)}
	keepExtensionExtra(body, stored)
	var got map[string]string
	if err := json.Unmarshal(body.Extra, &got); err != nil {
		t.Fatal(err)
	}
	if got["activeResumeId"] != "new" || got["note"] != "y" {
		t.Fatalf("extra = %v", got)
	}
	if _, kept := got["activeResumeVariantId"]; kept {
		t.Fatalf("stale variant kept: %v", got)
	}
	empty := &ApplicantProfile{}
	keepExtensionExtra(empty, stored)
	if !strings.Contains(string(empty.Extra), `"activeResumeId":"new"`) {
		t.Fatalf("missing extra lost the choice: %s", empty.Extra)
	}
}

func TestAgedStartDateDoesNotBlockOtherEdits(t *testing.T) {
	now := time.Date(2026, 11, 15, 0, 0, 0, 0, time.UTC)
	old := "2024-01-01"
	p := ApplicantProfile{StartMode: "date", StartDate: old}
	if err := normalizeProfileFields(&p, now); err == nil || !strings.Contains(err.Error(), "Pick a start date between") {
		t.Fatalf("a new out-of-range date: err = %v", err)
	}
	p = ApplicantProfile{StartMode: "date", StartDate: old}
	if err := normalizeProfileFieldsKeeping(&p, now, old); err != nil {
		t.Fatalf("unchanged start date refused: %v", err)
	}
	p = ApplicantProfile{StartMode: "date", StartDate: "2023-06-01"}
	if err := normalizeProfileFieldsKeeping(&p, now, old); err == nil {
		t.Fatal("a changed out-of-range date was accepted")
	}
}

func TestDecideMatchRejectsUnknownDecisionFirst(t *testing.T) {
	h := &Handler{}
	_, err := h.decideMatch(context.Background(), &profile.Profile{ID: "p"}, &Application{ID: "a"}, "maybe", "", "mcp")
	var userErr mcpUserError
	if !errors.As(err, &userErr) || !strings.Contains(userErr.msg, "approve or decline") {
		t.Fatalf("err = %v", err)
	}
}

func TestAllowOAuthEndpointRateLimit(t *testing.T) {
	now := time.Now()
	key := "test-oauth-limit-ip"
	for i := range 3 {
		if !allowOAuthEndpoint("token", key, 3, time.Minute, now) {
			t.Fatalf("call %d unexpectedly limited", i)
		}
	}
	if allowOAuthEndpoint("token", key, 3, time.Minute, now) {
		t.Fatal("4th call should be rate-limited")
	}
	if !allowOAuthEndpoint("revoke", key, 3, time.Minute, now) {
		t.Fatal("different bucket should have independent quota")
	}
}
