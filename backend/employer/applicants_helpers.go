package employer

import (
	"encoding/json"
	"slices"
	"strings"
)

func terminalStage(stage string) bool {
	return stage == "hired" || stage == "rejected" || stage == "withdrawn"
}

// terminalInterviewPatch is the only interview change a closed application
// accepts: closing a scheduled interview out (cancelled or completed), with an
// optional note. Rescheduling or reopening needs a live application.
func terminalInterviewPatch(patch interviewBody) bool {
	if patch.Status == nil || patch.StartsAt != nil || patch.EndsAt != nil ||
		patch.Timezone != nil || patch.Location != nil || patch.MeetingURL != nil {
		return false
	}
	status := strings.TrimSpace(*patch.Status)
	return status == "cancelled" || status == "completed"
}

func validStageTransition(from, to string) bool {
	if from == to {
		return true
	}
	if from == "hired" || from == "rejected" || from == "withdrawn" {
		return false
	}
	return validStages[to]
}

func candidatePipelineStatus(stage string) string {
	switch stage {
	case "interview":
		return "interviewing"
	case "offer", "hired":
		return "offer"
	case "rejected":
		return "rejected"
	case "withdrawn":
		return "withdrawn"
	default:
		return "applied"
	}
}

var stageLabels = map[string]string{
	"new": "New", "screening": "Screening", "interview": "Interview", "offer": "Offer",
	"hired": "Hired", "rejected": "Rejected", "withdrawn": "Withdrawn",
}

// stageLabel is the stage as people read it ("Screening"), never the stored key.
func stageLabel(stage string) string {
	if label, ok := stageLabels[stage]; ok {
		return label
	}
	return stage
}

// candidateStageMessage tells the candidate, in plain words, what an employer's
// stage move means for their application.
func candidateStageMessage(stage string) string {
	switch stage {
	case "new":
		return "Your application is in review."
	case "screening":
		return "Your application moved to screening."
	case "interview":
		return "You moved to the interview stage."
	case "offer":
		return "You reached the offer stage."
	case "hired":
		return "Congratulations, you were hired."
	case "rejected":
		return "The employer decided not to move forward with your application."
	case "withdrawn":
		return "Your application was marked as withdrawn."
	}
	return "Your application was updated."
}

// labelledAnswers turns the stored answers (keyed by question id) into the
// questions as the candidate saw them, in that order, so the employer reads
// "Are you authorized to work in Switzerland?" rather than a slug. An id the
// answered set lacks takes the current posting's prompt, then the id itself.
// changed reports that the posting's current questions word an answered
// question differently, or no longer ask it.
func labelledAnswers(answeredQuestions, currentQuestions, rawAnswers json.RawMessage) (json.RawMessage, bool) {
	var answers map[string]json.RawMessage
	if len(rawAnswers) == 0 || json.Unmarshal(rawAnswers, &answers) != nil || len(answers) == 0 {
		return rawAnswers, false
	}
	var asked, now []ScreeningQuestion
	_ = json.Unmarshal(answeredQuestions, &asked)
	_ = json.Unmarshal(currentQuestions, &now)
	currentPrompts := make(map[string]string, len(now))
	for _, question := range now {
		if _, seen := currentPrompts[question.ID]; !seen {
			currentPrompts[question.ID] = strings.TrimSpace(question.Prompt)
		}
	}
	type labelled struct {
		ID       string          `json:"id"`
		Question string          `json:"question"`
		Answer   json.RawMessage `json:"answer"`
	}
	out := make([]labelled, 0, len(answers))
	used := make(map[string]bool, len(answers))
	changed := false
	for _, question := range asked {
		answer, ok := answers[question.ID]
		if !ok || used[question.ID] {
			continue
		}
		used[question.ID] = true
		prompt := strings.TrimSpace(question.Prompt)
		if currentPrompt, still := currentPrompts[question.ID]; !still || currentPrompt != prompt {
			changed = true
		}
		if prompt == "" {
			prompt = question.ID
		}
		out = append(out, labelled{ID: question.ID, Question: prompt, Answer: answer})
	}
	rest := make([]string, 0)
	for id := range answers {
		if !used[id] {
			rest = append(rest, id)
		}
	}
	slices.Sort(rest)
	for _, id := range rest {
		prompt := currentPrompts[id]
		if prompt == "" {
			prompt = id
		}
		out = append(out, labelled{ID: id, Question: prompt, Answer: answers[id]})
	}
	body, err := json.Marshal(out)
	if err != nil {
		return rawAnswers, false
	}
	return body, changed
}
