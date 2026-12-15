package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type inboxSummaryTestStore struct {
	*extensionCompanionTestStore
	aiApplyStore
	runs    []AIApplyRun
	inbound []inboundApplyMail
}

func (s *inboxSummaryTestStore) RecentInboundApplyMail(context.Context, string, time.Time, int) ([]inboundApplyMail, error) {
	return s.inbound, nil
}

func (s *inboxSummaryTestStore) ListAIApplyRuns(context.Context, string, int) ([]AIApplyRun, error) {
	return s.runs, nil
}

type inboxVerification struct {
	Found          bool    `json:"found"`
	Code           string  `json:"code"`
	Link           *string `json:"link"`
	From           string  `json:"from"`
	SenderVerified *bool   `json:"senderVerified"`
}

func inboxSummary(t *testing.T, store *inboxSummaryTestStore) inboxVerification {
	t.Helper()
	const token = "ljx_inbox-summary"
	store.authTokenHash = extensionTokenHash(token)
	store.authScopes = baseExtensionScopes
	req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/inbox/summary", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	extensionTestMux(store).ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	var body struct {
		Verification inboxVerification `json:"verification"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body.Verification
}

func greenhouseInboxStore(mail ...inboundApplyMail) *inboxSummaryTestStore {
	return &inboxSummaryTestStore{
		extensionCompanionTestStore: &extensionCompanionTestStore{apps: []Application{{
			ID:           "33333333-3333-3333-3333-333333333333",
			Status:       "applied",
			CanonicalURL: "https://boards.greenhouse.io/acme/jobs/99",
			ATSProvider:  "greenhouse",
		}}},
		inbound: mail,
	}
}

func TestInboxSummaryVerifiesSenderAgainstRecentApplications(t *testing.T) {
	now := time.Now().UTC()
	for _, tc := range []struct {
		name     string
		mail     inboundApplyMail
		code     string
		link     string
		verified bool
	}{
		{
			name:     "allowed sender with https link",
			mail:     inboundApplyMail{From: "Greenhouse <no-reply@us.greenhouse-mail.io>", Subject: "Verify your email", BodyText: "Your code is 482913. Or open https://boards.greenhouse.io/verify?token=ok", ReceivedAt: now, SenderVerified: true},
			code:     "482913",
			link:     "https://boards.greenhouse.io/verify?token=ok",
			verified: true,
		},
		{
			name:     "lookalike domain",
			mail:     inboundApplyMail{From: "no-reply@greenhouse.io.verify-account.example", Subject: "Verify your email", BodyText: "Your code is 111222. Or open https://greenhouse.io.verify-account.example/verify?token=pwn", ReceivedAt: now},
			code:     "111222",
			verified: false,
		},
		{
			name:     "display name spoofing an allowed address",
			mail:     inboundApplyMail{From: `"no-reply@greenhouse.io" <attacker@evil.example>`, Subject: "Verify your email", BodyText: "Your code is 333444. https://evil.example/verify?token=pwn", ReceivedAt: now},
			code:     "333444",
			verified: false,
		},
		{
			name:     "http link from allowed sender",
			mail:     inboundApplyMail{From: "no-reply@greenhouse.io", Subject: "Confirm your account", BodyText: "Code 556677. http://boards.greenhouse.io/verify?token=plain", ReceivedAt: now, SenderVerified: true},
			code:     "556677",
			link:     "",
			verified: true,
		},
		{
			name:     "allowed sender linking elsewhere",
			mail:     inboundApplyMail{From: "no-reply@greenhouse.io", Subject: "Confirm your account", BodyText: "Code 778899. https://evil.example/verify?token=pwn", ReceivedAt: now, SenderVerified: true},
			code:     "778899",
			link:     "",
			verified: true,
		},
		{
			name:     "allowed sender the mail server did not authenticate",
			mail:     inboundApplyMail{From: "no-reply@greenhouse.io", Subject: "Confirm your account", BodyText: "Code 778899. https://boards.greenhouse.io/verify?token=spoof", ReceivedAt: now},
			code:     "778899",
			verified: false,
		},
		{
			name:     "unknown sender with a code",
			mail:     inboundApplyMail{From: "security@unknown-sender.example", Subject: "Your verification code", BodyText: "Use 908172 to sign in at https://unknown-sender.example/verify?token=x", ReceivedAt: now, SenderVerified: true},
			code:     "908172",
			verified: false,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := inboxSummary(t, greenhouseInboxStore(tc.mail))
			if !got.Found || got.Code != tc.code || got.SenderVerified == nil || *got.SenderVerified != tc.verified {
				t.Fatalf("verification = %+v, want code %q verified %v", got, tc.code, tc.verified)
			}
			if !tc.verified {
				if got.Link != nil {
					t.Fatalf("unverified sender handed over a link %q", *got.Link)
				}
				return
			}
			if got.Link == nil || *got.Link != tc.link {
				t.Fatalf("link = %v, want %q", got.Link, tc.link)
			}
		})
	}
}

func TestInboxSummaryPrefersVerifiedSenderAndUsesRuns(t *testing.T) {
	now := time.Now().UTC()
	store := greenhouseInboxStore(
		inboundApplyMail{From: "noreply@phish.example", Subject: "Your verification code", BodyText: "Code 000111", ReceivedAt: now},
		inboundApplyMail{From: "Workday <noreply@myworkday.com>", Subject: "Verify your account", BodyText: "Code 246810 https://acme.wd5.myworkdayjobs.com/verify?token=ok", ReceivedAt: now.Add(-time.Minute), SenderVerified: true},
	)
	store.runs = []AIApplyRun{{ApplyURL: "https://acme.wd5.myworkdayjobs.com/External/job/1", SiteKey: "workday:acme.wd5.myworkdayjobs.com", ATSProvider: "workday"}}
	got := inboxSummary(t, store)
	if got.Code != "246810" || got.SenderVerified == nil || !*got.SenderVerified || got.Link == nil || *got.Link != "https://acme.wd5.myworkdayjobs.com/verify?token=ok" {
		t.Fatalf("verification = %+v", got)
	}

	store.runs = nil
	got = inboxSummary(t, store)
	if got.Code != "000111" || got.SenderVerified == nil || *got.SenderVerified || got.Link != nil {
		t.Fatalf("without the Workday run every sender is unverified: %+v", got)
	}
}

func TestInboxSummaryFallbackMessagesAreVerifiedToo(t *testing.T) {
	store := greenhouseInboxStore()
	store.messages = []EmailMessage{{
		Direction:   "inbound",
		FromAddress: "no-reply@greenhouse.io.attacker.example",
		Subject:     "Your security code",
		BodyText:    "Enter verification code 842917 or click https://greenhouse.io.attacker.example/verify/abc to confirm.",
		ReceivedAt:  time.Now().UTC(),
	}}
	got := inboxSummary(t, store)
	if got.Code != "842917" || got.SenderVerified == nil || *got.SenderVerified || got.Link != nil {
		t.Fatalf("verification = %+v", got)
	}
}

func TestVerificationDomainsSkipConsumerMailboxes(t *testing.T) {
	allowed := verificationDomains(
		verificationSite{applyURL: "https://mail.yahoo.com/d/folders/1"},
		verificationSite{applyURL: "https://jobs.lever.co/acme/1", atsProvider: "lever"},
	)
	if allowed["yahoo.com"] || !allowed["lever.co"] {
		t.Fatalf("allowed = %v", allowed)
	}
	code, link, verified := extractInboxVerification(inboundApplyMail{
		From: "attacker@yahoo.com", Subject: "Verification code", BodyText: "Code 135790 https://login.yahoo.com/verify?token=x", SenderVerified: true,
	}, allowed)
	if verified || link != "" || code != "135790" {
		t.Fatalf("consumer mailbox sender: code=%q link=%q verified=%v", code, link, verified)
	}
}

func TestInboxVerificationLinkMustShareSenderDomainOrATS(t *testing.T) {
	allowed := verificationDomains(
		verificationSite{applyURL: "https://careers.acme.com/jobs/1", atsProvider: "workday"},
		verificationSite{applyURL: "https://jobs.lever.co/beta/2", atsProvider: "lever"},
	)
	for _, tc := range []struct {
		from, body, link string
	}{
		{"noreply@myworkday.com", "Verify https://acme.wd1.myworkdayjobs.com/verify?token=1", "https://acme.wd1.myworkdayjobs.com/verify?token=1"},
		{"noreply@myworkday.com", "Verify https://careers.acme.com/verify?token=2", ""},
		{"noreply@myworkday.com", "Verify https://jobs.lever.co/verify?token=3", ""},
		{"talent@acme.com", "Verify https://careers.acme.com/verify?token=4", "https://careers.acme.com/verify?token=4"},
	} {
		_, link, verified := extractInboxVerification(inboundApplyMail{From: tc.from, Subject: "Confirm your email", BodyText: tc.body, SenderVerified: true}, allowed)
		if !verified || link != tc.link {
			t.Errorf("%s / %s: link=%q verified=%v, want %q", tc.from, tc.body, link, verified, tc.link)
		}
	}
}

func TestEmailSenderDomainRejectsMalformedAddresses(t *testing.T) {
	for from, want := range map[string]string{
		"Workday <noreply@myworkday.com>":          "myworkday.com",
		"noreply@mail.acme.co.uk":                  "acme.co.uk",
		`"x@myworkday.com" <a@evil.example>`:       "evil.example",
		"a@b@myworkday.com":                        "",
		"noreply@myworkday.com> <attacker@evil.io": "",
	} {
		if got := emailSenderDomain(from); got != want {
			t.Errorf("emailSenderDomain(%q) = %q, want %q", from, got, want)
		}
	}
}
