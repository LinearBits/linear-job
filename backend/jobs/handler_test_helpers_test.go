package jobs

import (
	"context"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/access/accesstest"
)

func configureHealthyApplyInbox(h *Handler) {
	h.mail = mail.NewService(&fakeDeliverer{}, mail.Config{
		ApplyMailDomain: "careers.linearbits.com", ResendWebhookSecret: "test-secret",
	})
	h.applyInboxMXHealthy = func(context.Context, string) bool { return true }
}

// newTestHandler is NewHandler on a catalog where every plan holds assisted
// apply and the paid plans hold AI résumé tools, the shape the source
// service's plan table had.
func newTestHandler(repo Store, auth profile.Authenticator, resumes ResumeSource, profiles AIKeyStore, ai *resumeopenai.Client, mailSvc *mail.Service) *Handler {
	h := NewHandler(repo, auth, resumes, profiles, ai, mailSvc)
	h.SetEntitlementEngine(accesstest.Engine())
	return h
}
