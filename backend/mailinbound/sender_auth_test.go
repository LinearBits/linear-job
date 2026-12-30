package mailinbound

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
)

func candidateThreadStore() *trustStore {
	return &trustStore{
		threads:  map[string]applymail.EmailThread{"sent-1": {ID: "thread-1", ApplicationID: "app-1", JobID: "job-1"}},
		outbound: map[string]string{"sent-1": "thread-1"},
	}
}

func TestSenderVerdictIsStoredOnlyForAnAuthenticatedSender(t *testing.T) {
	store := candidateThreadStore()
	deliverForTest(t, store, interviewMail(`{"references":["<sent-1@resend.dev>"],`+authenticated+`}`))
	if len(store.verified) != 1 || store.verified[0] != 1 {
		t.Fatalf("verified = %v, want the stored message", store.verified)
	}

	store = candidateThreadStore()
	deliverForTest(t, store, interviewMail(`{"references":["<sent-1@resend.dev>"],"authentication":{"spf":"pass","dkim":"pass","dmarc":"fail"}}`))
	if len(store.verified) != 0 {
		t.Fatalf("an unaligned dkim pass with dmarc fail was recorded verified: %v", store.verified)
	}
	store = candidateThreadStore()
	deliverForTest(t, store, interviewMail(`{"references":["<sent-1@resend.dev>"],"authentication":{"spf":"pass","dkim":"pass"}}`))
	if len(store.verified) != 0 {
		t.Fatalf("an unaligned dkim pass without dmarc was recorded verified: %v", store.verified)
	}
	store = candidateThreadStore()
	deliverForTest(t, store, interviewMail(`{"references":["<sent-1@resend.dev>"],"headers":{"authentication-results":"mx.acme.test; dkim=pass; dmarc=pass"},"authentication":{"spf":"pass","dkim":"gray","dmarc":"gray"}}`))
	if len(store.verified) != 0 {
		t.Fatalf("an unauthenticated sender was recorded verified: %v", store.verified)
	}
}

// A lost verdict would leave the mail unverified for good, so the provider
// must retry the delivery.
func TestSenderVerdictWriteFailureFailsTheDelivery(t *testing.T) {
	store := candidateThreadStore()
	store.verifyErr = errors.New("db down")
	h := NewHandler(sharedmail.NewService(nil, sharedmail.Config{ApplyMailDomain: "careers.example.test"}), store, nil, nil)
	code, _, err := h.deliverInbound(context.Background(), &applymail.InboxProfile{ProfileID: "profile-1", ApplyInboxEnabled: true},
		interviewMail(`{"references":["<sent-1@resend.dev>"],`+authenticated+`}`), "provider-1", "email.received")
	if err == nil || code != 500 || len(store.events) != 0 || len(store.notifications) != 0 {
		t.Fatalf("code=%d err=%v events=%d notifications=%d", code, err, len(store.events), len(store.notifications))
	}
}

// Quoting the candidate's own Message-ID is not enough when the provider did
// not authenticate the sender: the invite lands in Interviews unlinked.
func TestInterviewReplyInTheCandidatesThreadFromAnUnauthenticatedSenderKeepsNoLink(t *testing.T) {
	store := candidateThreadStore()
	deliverForTest(t, store, interviewMail(`{"references":["<sent-1@resend.dev>"],"authentication":{"spf":"pass","dkim":"fail","dmarc":"fail"}}`))
	if len(store.events) != 1 {
		t.Fatalf("events = %+v, want one unlinked event", store.events)
	}
	if event := store.events[0]; event.ActionURL != "" || event.ApplicationID != "" || event.JobID != "" {
		t.Fatalf("unauthenticated sender kept trusted fields: %+v", event)
	}
}

func TestUntrustedInterviewEventCarriesNoLinkInItsSummaryOrTitle(t *testing.T) {
	store := &trustStore{}
	mail := interviewMail("")
	mail.Subject = "Interview: book at https://evil.test/slot or www.evil.test now"
	deliverForTest(t, store, mail)
	if len(store.events) != 1 {
		t.Fatalf("events = %+v", store.events)
	}
	event := store.events[0]
	for _, text := range []string{event.Summary, event.Title} {
		if containsLink(text) || strings.Contains(text, "evil.test") {
			t.Fatalf("untrusted event text kept a link: summary=%q title=%q", event.Summary, event.Title)
		}
	}
	if event.Title == "" {
		t.Fatalf("title emptied: %+v", event)
	}
}

func TestScrubLinks(t *testing.T) {
	for in, want := range map[string]string{
		"Pick a slot: https://evil.test/a?b=c then reply": "Pick a slot: then reply",
		"See WWW.Evil.test/x, or (hxxp://evil.test).":     "See or",
		"Tuesday at 3pm with Priya":                       "Tuesday at 3pm with Priya",
	} {
		if got := scrubLinks(in); got != want || containsLink(got) {
			t.Errorf("scrubLinks(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestForwardFromTheCandidatesAddressWithoutAuthenticationIsNotImported(t *testing.T) {
	store := &trustStore{ownAddresses: map[string]bool{"ada@personal.test": true}}
	mail := forwardedApplication("Ada Lovelace <ada@personal.test>")
	mail.RawJSON = json.RawMessage(`{"authentication":{"spf":"pass","dkim":"gray","dmarc":"fail"}}`)
	deliverForTest(t, store, mail)
	if len(store.imports) != 0 {
		t.Fatalf("a forward from a spoofable From was imported: %+v", store.imports)
	}
	if len(store.notifications) != 1 {
		t.Fatalf("notifications = %v, want the forward stored and announced as mail", store.notifications)
	}
}

func TestMailToASuspendedAccountIsHeldNotDelivered(t *testing.T) {
	store := candidateThreadStore()
	h := NewHandler(sharedmail.NewService(nil, sharedmail.Config{ApplyMailDomain: "careers.example.test"}), store, nil, nil)
	code, msg, err := h.holdInbound(context.Background(), &applymail.InboxProfile{ProfileID: "profile-1", ApplyInboxEnabled: true},
		interviewMail(`{"references":["<sent-1@resend.dev>"],`+authenticated+`}`), "provider-1", "email.received")
	if err != nil || code != 0 {
		t.Fatalf("hold: %d %s %v", code, msg, err)
	}
	if len(store.unforwarded) != 1 || store.unforwarded[0] != 1 || len(store.verified) != 1 {
		t.Fatalf("held message: personal copy dropped %v, verdict %v", store.unforwarded, store.verified)
	}
	if len(store.events) != 0 || len(store.stageMoves) != 0 || len(store.notifications) != 0 || len(store.imports) != 0 {
		t.Fatalf("held mail was acted on: events=%v moves=%v notifications=%v imports=%v", store.events, store.stageMoves, store.notifications, store.imports)
	}
}
