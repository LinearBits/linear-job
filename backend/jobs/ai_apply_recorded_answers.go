package jobs

import (
	"context"
	"log/slog"
	"strings"
)

// recordRunnerAnswers keeps what a run proposed and queues the questions it
// could not answer for the answer library. Errors are logged; it reports
// whether the run's answers were saved, which review before submit needs. A
// draft with no row of its own is changed in answers: the same question asked
// twice gets the recorded text, and one that cannot be told apart is blanked,
// since the review at Submit would never show it.
func (h *Handler) recordRunnerAnswers(ctx context.Context, profileID string, run *AIApplyRun, questions []aiQuestion, answers []aiAnswer) bool {
	ls, ok := h.learningStore()
	if !ok || run == nil {
		return false
	}
	rows := make([]RunAnswer, 0, len(answers))
	unanswered := make([]aiQuestion, 0)
	seen := map[string]int{}
	for i, a := range answers {
		if i >= len(questions) {
			break
		}
		q := questions[i]
		key := clampLen(normalizeQuestion(q.Label), 500)
		if a.Source == aiAnswerSourceApproved {
			continue
		}
		first, repeated := seen[key]
		if key == "" || repeated {
			if a.Source == "ai" || a.Source == "template" {
				answers[i] = aiAnswer{Key: a.Key, Source: "none"}
				if repeated && sameQuestionText(questions[first].Label, q.Label) {
					answers[i] = answers[first]
					answers[i].Key = a.Key
				}
			}
			continue
		}
		seen[key] = i
		source := a.Source
		switch source {
		case "library", "profile", "ai", "template":
		default:
			source = "none"
		}
		rows = append(rows, RunAnswer{
			Key: key, Label: q.Label, FieldType: clampLen(q.Type, 40), Options: q.Options,
			Required: q.Required, Answer: clampLen(a.Answer, answerLimit(q.Label)), Source: source,
		})
		if source == "none" && libraryReusable(q) {
			unanswered = append(unanswered, q)
		}
	}
	saved := true
	if err := ls.RecordRunAnswers(ctx, profileID, run.ID, rows); err != nil {
		saved = false
		slog.WarnContext(ctx, "jobs: AI Apply answer record failed", "profile", profileID, "run", run.ID, "error", err)
	}
	if err := ls.RecordAnswerRequests(ctx, profileID, run.ID, run.JobTitle, run.JobCompany, unanswered); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply unanswered-question record failed", "profile", profileID, "run", run.ID, "error", err)
	}
	return saved
}

// sameQuestionText compares two labels by their letters and digits alone,
// uncut and in every script.
func sameQuestionText(a, b string) bool {
	text := func(s string) string {
		return strings.TrimSpace(nonWordAnyScriptRe.ReplaceAllString(strings.ToLower(s), " "))
	}
	return text(a) == text(b)
}

// guessAnswerCategory files a question into the answer library's categories.
func guessAnswerCategory(label string) string {
	l := strings.ToLower(label)
	switch {
	case eeoRe.MatchString(label):
		return "eeo"
	case sponsorshipQuestionRe.MatchString(normalizeQuestion(label)) || workAuthorizationQuestionRe.MatchString(normalizeQuestion(label)) ||
		strings.Contains(l, "sponsor") || strings.Contains(l, "authoriz") || strings.Contains(l, "visa"):
		return "work_auth"
	case strings.Contains(l, "salary") || strings.Contains(l, "compensation") || strings.Contains(l, "bonus") || strings.Contains(l, "equity"):
		return "compensation"
	case strings.Contains(l, "relocat"):
		return "relocation"
	}
	return "general"
}

// saveLibraryAnswer writes answer for question into the library, updating the
// entry with the same normalized question when one exists. A blank category is
// guessed for a new entry and left alone on an existing one.
func (h *Handler) saveLibraryAnswer(ctx context.Context, profileID, category, question, answer string, library []Answer) error {
	key := normalizeQuestion(question)
	for _, existing := range library {
		if normalizeQuestion(existing.Question) == key {
			var moved *string
			if category != "" && category != existing.Category {
				moved = &category
			}
			if existing.Answer == answer && moved == nil {
				return nil
			}
			_, err := h.repo.UpdateAnswer(ctx, existing.ID, profileID, moved, nil, &answer, nil)
			return err
		}
	}
	_, err := h.repo.CreateAnswer(ctx, profileID, firstNonBlank(category, guessAnswerCategory(question)), clampLen(question, maxLongFieldLen), answer, false)
	return err
}

// libraryWorthy is whether a confirmed run answer should be reused on later
// forms: not job-specific, not a signature or consent, and short enough.
func libraryWorthy(a RunAnswer) bool {
	return a.Answer != "" && (a.Source == "ai" || a.Source == "template") &&
		libraryReusable(aiQuestion{Label: a.Label, Options: a.Options}) && !hasUnresolvedTemplateFields(a.Answer)
}
