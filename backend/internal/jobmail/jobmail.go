// Package jobmail owns what Jobs puts in the host's mail: the event banners
// of Jobs notifications, the plain candidate letter, the saved-search digest
// send, and the catalog entries that tell operators what Jobs sends. The
// host's shared/mail keeps the rendering kit and the templates themselves.
package jobmail

import (
	"context"
	"fmt"
	"html"
	"strings"

	"github.com/LinearBits/linear-bits/shared/mail"
)

// CandidateLetterHTML renders the candidate's own words without platform
// marketing, falling back to escaped text if the template fails.
func CandidateLetterHTML(body string) string {
	page, err := mail.NewRenderer().Render(mail.TemplateCandidateLetter, mail.CandidateLetterData{Body: strings.TrimSpace(body)})
	if err != nil {
		return "<p>" + html.EscapeString(body) + "</p>"
	}
	return page
}

// NotificationHero picks the banner art for a Jobs notification event.
func NotificationHero(event string) string {
	switch event {
	case "interview":
		return mail.HeroCalendar
	case "job_match":
		return mail.HeroDigest
	default:
		return mail.HeroJobs
	}
}

// SendSavedSearchDigest sends one batched digest for a saved search — never
// one email per job.
func SendSavedSearchDigest(ctx context.Context, svc *mail.Service, to string, data mail.SavedSearchDigestData) error {
	n := len(data.Jobs)
	subject := fmt.Sprintf("%d new match%s for \"%s\"", n, plural(n), data.SearchName)
	return svc.SendTemplate(ctx, to, subject, mail.TemplateSavedSearchDigest, data)
}

func plural(n int) string {
	if n == 1 {
		return ""
	}
	return "es"
}
