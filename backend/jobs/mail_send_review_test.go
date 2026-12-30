package jobs

import (
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
)

func TestReplyRecipientPrefersAPersonOutsideTheApplyDomain(t *testing.T) {
	h := &Handler{mail: mail.NewService(nil, mail.Config{ApplyMailDomain: "careers.example"})}
	cases := []struct {
		candidates []string
		want       string
	}{
		{[]string{"Recruiter <Rec@Corp.test>", "no-reply@ats.test"}, "rec@corp.test"},
		{[]string{"no-reply@ats.test", "dana@corp.test"}, "dana@corp.test"},
		{[]string{"no-reply@ats.test", "me@careers.example"}, "no-reply@ats.test"},
		{[]string{"a@x.test, b@y.test", "", "me@APPLY.example"}, ""},
	}
	for _, c := range cases {
		if got := h.replyRecipient(c.candidates...); got != c.want {
			t.Errorf("replyRecipient(%q) = %q, want %q", c.candidates, got, c.want)
		}
	}
}

func TestOneLineHeaderAndOptionalID(t *testing.T) {
	if got := applymail.OneLineHeader(" Interview\r\nnext\tweek\x00 "); got != "Interview next week" {
		t.Fatalf("OneLineHeader = %q", got)
	}
	if got := replySubject("Offer\nletter"); got != "Re: Offer letter" {
		t.Fatalf("replySubject = %q", got)
	}
	blank, spaced := " ", " 7f2c1f9e-0000-4000-8000-000000000001 "
	if optionalID(nil) != nil || optionalID(&blank) != nil {
		t.Fatal("blank id kept")
	}
	if got := optionalID(&spaced); got == nil || *got != strings.TrimSpace(spaced) {
		t.Fatalf("optionalID = %v", got)
	}
}

func TestEmailApplyBadRequestMessageHidesWrappedErrors(t *testing.T) {
	if got := emailApplyBadRequestMessage("enable your apply inbox before applying"); got != "enable your apply inbox before applying" {
		t.Fatalf("own message changed: %q", got)
	}
	if got := emailApplyBadRequestMessage(`mail: resend status 422: {"message":"kit"}`); strings.Contains(got, "resend") {
		t.Fatalf("wrapped error leaked: %q", got)
	}
}

func TestIsForwardedCopyAndNoReply(t *testing.T) {
	if !isForwardedCopy([]byte(`{"forwardOf":12}`)) || isForwardedCopy([]byte(`{"providerId":"x"}`)) || isForwardedCopy(nil) {
		t.Fatal("isForwardedCopy")
	}
	for addr, want := range map[string]bool{
		"no-reply@greenhouse.io": true, "noreply@x.test": true, "no_reply@x.test": true,
		"donotreply@x.test": true, "notifications@x.test": true, "dana@x.test": false, "noreen@x.test": false,
	} {
		if IsNoReplyAddress(addr) != want {
			t.Errorf("IsNoReplyAddress(%q) != %v", addr, want)
		}
	}
}
