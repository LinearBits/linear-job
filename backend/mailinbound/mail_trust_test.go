package mailinbound

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
)

// trustStore is the part of InboundStore deliverInbound uses. Threads are
// found by any quoted id, as the repository does; only ids in outbound are
// mail the candidate sent.
type trustStore struct {
	InboundStore
	threads       map[string]applymail.EmailThread
	outbound      map[string]string
	ownAddresses  map[string]bool
	nextID        int64
	events        []applymail.InterviewEventInput
	imports       []applymail.ForwardedApplication
	stageMoves    []string
	notifications []string
	verified      []int64
	verifyErr     error
	unforwarded   []int64
}

func (s *trustStore) MarkEmailMessageSenderVerified(_ context.Context, id int64, _ string) error {
	if s.verifyErr != nil {
		return s.verifyErr
	}
	s.verified = append(s.verified, id)
	return nil
}

func (s *trustStore) GetEmailMessageByProviderID(context.Context, string, string) (*applymail.EmailMessage, error) {
	return nil, nil
}

func (s *trustStore) FindEmailThreadByMessageIDs(_ context.Context, _ string, ids []string) (*applymail.EmailThread, error) {
	for _, id := range ids {
		if thread, ok := s.threads[id]; ok {
			return &thread, nil
		}
	}
	return nil, nil
}

func (s *trustStore) QuotesOutboundMessage(_ context.Context, _, threadID string, ids []string) (bool, error) {
	for _, id := range ids {
		if s.outbound[id] == threadID {
			return true, nil
		}
	}
	return false, nil
}

func (s *trustStore) OutboundThreadByMessageIDs(_ context.Context, _ string, ids []string) (*applymail.EmailThread, error) {
	for _, id := range ids {
		threadID := s.outbound[id]
		if threadID == "" {
			continue
		}
		for _, thread := range s.threads {
			if thread.ID == threadID {
				return &thread, nil
			}
		}
	}
	return nil, nil
}

func (s *trustStore) IsCandidateAddress(_ context.Context, _, address string) (bool, error) {
	return s.ownAddresses[address], nil
}

func (s *trustStore) FindEmailThreadBySubject(context.Context, string, string, string) (*applymail.EmailThread, error) {
	return nil, nil
}

func (s *trustStore) message(threadID string) applymail.EmailMessage {
	s.nextID++
	return applymail.EmailMessage{ID: s.nextID, ThreadID: threadID, ReceivedAt: time.Now()}
}

func (s *trustStore) AppendEmailMessageToThread(_ context.Context, threadID, _, _, _, _, _ string, _ []string, _, _ string, _ json.RawMessage) (applymail.EmailMessage, error) {
	return s.message(threadID), nil
}

func (s *trustStore) MatchInboundApplication(context.Context, string, string, string) (*applymail.InboundApplication, error) {
	return nil, nil
}

func (s *trustStore) AppendEmailMessage(context.Context, string, *string, *string, string, string, string, string, string, []string, string, string, json.RawMessage) (applymail.EmailThread, applymail.EmailMessage, error) {
	return applymail.EmailThread{ID: "thread-new"}, s.message("thread-new"), nil
}

func (s *trustStore) ReviveEmailThread(context.Context, string, string) error { return nil }

func (s *trustStore) InboundMailFlood(context.Context, string) bool { return false }

func (s *trustStore) ImportForwardedApplication(_ context.Context, _, _ string, _ int64, candidate applymail.ForwardedApplication) (string, error) {
	s.imports = append(s.imports, candidate)
	return "app-imported", nil
}

func (s *trustStore) RecordRecruiterActivity(context.Context, string, string, string, time.Time) error {
	return nil
}

func (s *trustStore) AdvanceApplicationStatusFromMail(_ context.Context, id, _, status string, _ time.Time) error {
	s.stageMoves = append(s.stageMoves, id+":"+status)
	return nil
}

func (s *trustStore) SetEmailMessageLabel(context.Context, int64, string, string) (bool, error) {
	return true, nil
}

func (s *trustStore) ShouldForwardLabel(context.Context, string, string) bool { return false }

func (s *trustStore) SettleEmailForward(_ context.Context, id int64, _ string, forward bool) error {
	if !forward {
		s.unforwarded = append(s.unforwarded, id)
	}
	return nil
}

func (s *trustStore) UpsertInterviewEvent(_ context.Context, in applymail.InterviewEventInput) (applymail.InterviewEvent, error) {
	s.events = append(s.events, in)
	return applymail.InterviewEvent{ID: "event-1", ActionURL: in.ActionURL, ApplicationID: in.ApplicationID}, nil
}

func (s *trustStore) CreateInboundNotification(_ context.Context, _, kind, title, body string, _, _ *string) error {
	s.notifications = append(s.notifications, kind+"|"+title+"|"+body)
	return nil
}

const schedulingLink = "https://calendly.com/acme-recruiting/30min"

// authenticated is the receiving server's verdict for a sender whose DKIM
// signature matched its From domain.
const authenticated = `"authentication":{"spf":"pass","dkim":"pass","dmarc":"pass"}`

func interviewMail(raw string) *sharedmail.ReceivedEmail {
	mail := &sharedmail.ReceivedEmail{
		From:    "Recruiter <recruiter@acme.test>",
		To:      []string{"ada.lovelace.a1b2c3d4@careers.example.test"},
		Subject: "Re: Backend Engineer",
		Text:    "Please choose a time for your interview: " + schedulingLink,
	}
	if raw != "" {
		mail.RawJSON = json.RawMessage(raw)
	}
	return mail
}

func deliverForTest(t *testing.T, store *trustStore, mail *sharedmail.ReceivedEmail) {
	t.Helper()
	h := NewHandler(sharedmail.NewService(nil, sharedmail.Config{ApplyMailDomain: "careers.example.test"}), store, nil, nil)
	if code, msg, err := h.deliverInbound(context.Background(), &applymail.InboxProfile{ProfileID: "profile-1", ApplyInboxEnabled: true}, mail, "provider-1", "email.received"); err != nil || code != 0 {
		t.Fatalf("deliver: %d %s %v", code, msg, err)
	}
}

// An untrusted invite still reaches Interviews, but bare: no link, no
// application, no stage move.
func assertNoInterview(t *testing.T, store *trustStore) {
	t.Helper()
	if len(store.events) != 1 {
		t.Fatalf("events = %+v, want one unlinked event", store.events)
	}
	if event := store.events[0]; event.ActionURL != "" || event.ApplicationID != "" || event.JobID != "" || strings.Contains(event.Location, schedulingLink) {
		t.Fatalf("untrusted mail kept trusted fields: %+v", event)
	}
	if len(store.stageMoves) != 0 {
		t.Fatalf("untrusted mail moved stages %v", store.stageMoves)
	}
	if len(store.notifications) != 1 {
		t.Fatalf("notifications = %v, want the mail still announced once", store.notifications)
	}
	notice := store.notifications[0]
	if strings.Contains(notice, schedulingLink) || strings.Contains(notice, "scheduling link") {
		t.Fatalf("untrusted interview mail notice = %q", notice)
	}
}

func TestForgedInterviewMailWithoutThreadHeadersKeepsNoLink(t *testing.T) {
	store := &trustStore{}
	deliverForTest(t, store, interviewMail(""))
	assertNoInterview(t, store)
}

// A forger can quote their own earlier mail: that finds the thread, which an
// employer's colleague replying needs, but proves nothing about the sender.
func TestInterviewMailQuotingOnlyInboundMessagesKeepsNoLink(t *testing.T) {
	store := &trustStore{
		threads:  map[string]applymail.EmailThread{"forged-1": {ID: "thread-1", ApplicationID: "app-1"}},
		outbound: map[string]string{"sent-1": "thread-1"},
	}
	deliverForTest(t, store, interviewMail(`{"in_reply_to":"<forged-1@evil.test>"}`))
	assertNoInterview(t, store)
}

func TestInterviewReplyInTheCandidatesThreadCreatesEventWithLink(t *testing.T) {
	store := &trustStore{
		threads:  map[string]applymail.EmailThread{"sent-1": {ID: "thread-1", ApplicationID: "app-1", JobID: "job-1"}},
		outbound: map[string]string{"sent-1": "thread-1"},
	}
	h := NewHandler(sharedmail.NewService(nil, sharedmail.Config{ApplyMailDomain: "careers.example.test"}), store, nil, nil)
	var published []string
	h.SetApplicationChangeHook(func(_ context.Context, profileID, applicationID string) {
		if len(store.events) != 1 {
			t.Fatal("published before the interview was stored")
		}
		published = append(published, profileID+":"+applicationID)
	})
	mail := interviewMail(`{"references":["<root@acme.test>","<sent-1@resend.dev>"],` + authenticated + `}`)
	profile := &applymail.InboxProfile{ProfileID: "profile-1", ApplyInboxEnabled: true}
	if code, msg, err := h.deliverInbound(context.Background(), profile, mail, "provider-1", "email.received"); err != nil || code != 0 {
		t.Fatalf("deliver: %d %s %v", code, msg, err)
	}
	if len(published) != 1 || published[0] != "profile-1:app-1" {
		t.Fatalf("published = %v", published)
	}
	if len(store.events) != 1 {
		t.Fatalf("events = %+v, want one", store.events)
	}
	event := store.events[0]
	if event.ActionURL != schedulingLink || event.ApplicationID != "app-1" || event.JobID != "job-1" || event.ThreadID != "thread-1" {
		t.Fatalf("event = %+v", event)
	}
	if len(store.stageMoves) != 1 || store.stageMoves[0] != "app-1:interviewing" {
		t.Fatalf("stage moves = %v", store.stageMoves)
	}
	if len(store.notifications) != 1 || !strings.HasPrefix(store.notifications[0], "interview_request|") || !strings.Contains(store.notifications[0], "interview-event:event-1") {
		t.Fatalf("notifications = %v", store.notifications)
	}
}

func forwardedApplication(from string) *sharedmail.ReceivedEmail {
	return &sharedmail.ReceivedEmail{
		From:    from,
		To:      []string{"ada.lovelace.a1b2c3d4@careers.example.test"},
		Subject: "Fwd: Backend Engineer at Acme",
		Text: "Tracking this one.\n\n---------- Forwarded message ---------\n" +
			"From: Acme Careers <careers@acme.test>\nDate: Mon, 7 Dec 2026 09:00:00 -0500\n" +
			"Subject: Backend Engineer at Acme\n\nThanks for applying to Backend Engineer at Acme.",
	}
}

func TestForwardFromAStrangerIsNotImported(t *testing.T) {
	store := &trustStore{ownAddresses: map[string]bool{"ada@personal.test": true}}
	deliverForTest(t, store, forwardedApplication("Mallory <mallory@evil.test>"))
	if len(store.imports) != 0 {
		t.Fatalf("a stranger's forward was imported: %+v", store.imports)
	}
	if len(store.notifications) != 1 {
		t.Fatalf("notifications = %v, want the forward stored and announced as mail", store.notifications)
	}
}

func TestForwardFromAnApplyAliasIsNotImported(t *testing.T) {
	alias := "ada.lovelace.a1b2c3d4@careers.example.test"
	store := &trustStore{ownAddresses: map[string]bool{alias: true}}
	deliverForTest(t, store, forwardedApplication(alias))
	if len(store.imports) != 0 {
		t.Fatalf("a forward from an apply alias was imported: %+v", store.imports)
	}
}

func TestForwardFromTheCandidatesOwnAddressIsImported(t *testing.T) {
	store := &trustStore{ownAddresses: map[string]bool{"ada@personal.test": true}}
	mail := forwardedApplication("Ada Lovelace <Ada@Personal.test>")
	mail.RawJSON = json.RawMessage(`{` + authenticated + `}`)
	deliverForTest(t, store, mail)
	if len(store.imports) != 1 || store.imports[0].Sender != "careers@acme.test" {
		t.Fatalf("imports = %+v, want the candidate's forward", store.imports)
	}
	if len(store.events) != 0 || len(store.stageMoves) != 0 {
		t.Fatalf("a forward acted on its thread: events=%+v moves=%v", store.events, store.stageMoves)
	}
}

// References can name newer inbound mail filed on another thread; the
// candidate's own message still decides which thread the reply belongs to.
func TestInterviewReplyNamingAnotherThreadToo(t *testing.T) {
	store := &trustStore{
		threads: map[string]applymail.EmailThread{
			"other-9": {ID: "thread-2"},
			"sent-1":  {ID: "thread-1", ApplicationID: "app-1", JobID: "job-1"},
		},
		outbound: map[string]string{"sent-1": "thread-1"},
	}
	deliverForTest(t, store, interviewMail(`{"references":["<other-9@acme.test>","<sent-1@resend.dev>"],`+authenticated+`}`))
	if len(store.events) != 1 || store.events[0].ThreadID != "thread-1" || store.events[0].ActionURL != schedulingLink || store.events[0].ApplicationID != "app-1" {
		t.Fatalf("events = %+v, want the candidate's thread with its link", store.events)
	}
}
