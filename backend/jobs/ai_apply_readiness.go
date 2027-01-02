package jobs

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// AIApplyReadinessItem is one inline launch-readiness signal shown in the
// AI Apply control rail.
type AIApplyReadinessItem struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Status    string `json:"status"` // "ok" | "warn" | "blocker"
	Detail    string `json:"detail"`
	ActionKey string `json:"actionKey,omitempty"`
}

// AIApplyReadiness summarizes whether the candidate's profile, résumé, inbox,
// answers, AI route, credits, and companion runner are ready for smooth runs.
type AIApplyReadiness struct {
	Ready           bool                   `json:"ready"`
	Score           int                    `json:"score"`
	BlockersCount   int                    `json:"blockersCount"`
	WarningsCount   int                    `json:"warningsCount"`
	AnswerCount     int                    `json:"answerCount"`
	UnansweredCount int                    `json:"unansweredCount"`
	MissingVault    []string               `json:"missingVault,omitempty"`
	Items           []AIApplyReadinessItem `json:"items"`
}

type aiApplyReadinessRequestsStore interface {
	ListReadinessAnswerRequests(ctx context.Context, profileID string, answeredLabels []string) (int, error)
}

func (h *Handler) readinessAnswerCounts(ctx context.Context, profileID string) (int, int) {
	answers, err := h.repo.ListAnswers(ctx, profileID)
	answerCount := 0
	if err == nil {
		answerCount = len(answers)
	}
	openRequests := 0
	if rs := h.storesView().aiApplyReadinessRequestsStore; rs != nil {
		if n, err := rs.ListReadinessAnswerRequests(ctx, profileID, answeredRequestLabels(answers)); err == nil {
			openRequests = n
		}
	}
	return answerCount, openRequests
}

// buildAIApplyReadiness derives an inline launch-readiness summary using data
// already gathered for the AI Apply overview (plus lightweight résumé & answer counts).
func (h *Handler) buildAIApplyReadiness(
	ctx context.Context,
	profileID string,
	vault *ApplicantProfile,
	identity aiApplyIdentity,
	runner aiApplyRunner,
	credits *creditSnapshot,
	aiAvailable bool,
) AIApplyReadiness {
	if vault == nil {
		vault = &ApplicantProfile{}
	}
	items := make([]AIApplyReadinessItem, 0, 7)
	blockers := 0
	warnings := 0
	passed := 0

	add := func(item AIApplyReadinessItem) {
		switch item.Status {
		case "ok":
			passed++
		case "blocker":
			blockers++
		case "warn":
			warnings++
		}
		items = append(items, item)
	}

	// 1. Résumé document ready
	hasResume, resumeDetail := h.checkPreflightResume(ctx, profileID, vault, nil)
	if hasResume {
		add(AIApplyReadinessItem{
			ID:        "resume",
			Label:     "Résumé",
			Status:    "ok",
			Detail:    resumeDetail,
			ActionKey: "resumes",
		})
	} else {
		add(AIApplyReadinessItem{
			ID:        "resume",
			Label:     "Résumé",
			Status:    "blocker",
			Detail:    "Upload a résumé so AI Apply can attach it",
			ActionKey: "resumes",
		})
	}

	// 2. Identity & Apply Inbox
	hasName := strings.TrimSpace(vault.FullName) != ""
	inboxOK := identity.InboxStatus == "active" && strings.TrimSpace(identity.Email) != ""
	switch {
	case hasName && inboxOK:
		add(AIApplyReadinessItem{
			ID:        "identity",
			Label:     "Apply identity",
			Status:    "ok",
			Detail:    identity.Email,
			ActionKey: "identity",
		})
	case !hasName:
		add(AIApplyReadinessItem{
			ID:        "identity",
			Label:     "Apply identity",
			Status:    "blocker",
			Detail:    "Add your full name in Profile & answers",
			ActionKey: "profile",
		})
	default:
		add(AIApplyReadinessItem{
			ID:        "identity",
			Label:     "Apply inbox",
			Status:    "blocker",
			Detail:    "Apply inbox mail delivery is not ready",
			ActionKey: "identity",
		})
	}

	// 3. Vault essentials (phone, location, work auth & sponsorship)
	missingVault := make([]string, 0, 3)
	if strings.TrimSpace(vault.Phone) == "" {
		missingVault = append(missingVault, "phone")
	}
	if firstNonBlank(vault.Location, vault.City, vault.Country) == "" {
		missingVault = append(missingVault, "location")
	}
	if vault.WorkAuthorized == nil || vault.NeedsSponsorship == nil {
		missingVault = append(missingVault, "work authorization")
	}
	if len(missingVault) == 0 {
		add(AIApplyReadinessItem{
			ID:        "vault",
			Label:     "Applicant vault",
			Status:    "ok",
			Detail:    "Contact, location & work auth set",
			ActionKey: "profile",
		})
	} else {
		add(AIApplyReadinessItem{
			ID:        "vault",
			Label:     "Applicant vault",
			Status:    "warn",
			Detail:    "Missing " + strings.Join(missingVault, ", "),
			ActionKey: "profile",
		})
	}

	// 4. Chrome Companion runner
	if runner.Connected {
		add(AIApplyReadinessItem{
			ID:        "companion",
			Label:     "Job Companion",
			Status:    "ok",
			Detail:    "Linked to your account",
			ActionKey: "extension",
		})
	} else {
		add(AIApplyReadinessItem{
			ID:        "companion",
			Label:     "Job Companion",
			Status:    "warn",
			Detail:    "Connect Chrome extension for browser runs",
			ActionKey: "extension",
		})
	}

	// 5. Answer Library & unanswered questions
	answerCount, unansweredCount := h.readinessAnswerCounts(ctx, profileID)
	switch {
	case unansweredCount > 0:
		add(AIApplyReadinessItem{
			ID:        "answers",
			Label:     "Answer library",
			Status:    "warn",
			Detail:    fmt.Sprintf("%d saved · %d unanswered", answerCount, unansweredCount),
			ActionKey: "answers",
		})
	case answerCount == 0:
		add(AIApplyReadinessItem{
			ID:        "answers",
			Label:     "Answer library",
			Status:    "warn",
			Detail:    "Add reusable answers for fewer pauses",
			ActionKey: "answers",
		})
	default:
		add(AIApplyReadinessItem{
			ID:        "answers",
			Label:     "Answer library",
			Status:    "ok",
			Detail:    fmt.Sprintf("%d saved answers", answerCount),
			ActionKey: "answers",
		})
	}

	// 6. AI provider route
	if aiAvailable {
		add(AIApplyReadinessItem{
			ID:        "ai",
			Label:     "AI drafting",
			Status:    "ok",
			Detail:    "Ready to draft screening answers",
			ActionKey: "ai-keys",
		})
	} else {
		add(AIApplyReadinessItem{
			ID:        "ai",
			Label:     "AI drafting",
			Status:    "warn",
			Detail:    "Connect an AI key or use saved answers",
			ActionKey: "ai-keys",
		})
	}

	// 7. Credits
	switch {
	case credits == nil:
	case credits.allHeld():
		add(AIApplyReadinessItem{
			ID:        "credits",
			Label:     "Credits",
			Status:    "warn",
			Detail:    creditsHeldMessage,
			ActionKey: "credits",
		})
	case credits.available() == 0:
		add(AIApplyReadinessItem{
			ID:        "credits",
			Label:     "Credits",
			Status:    "blocker",
			Detail:    "0 spendable credits left",
			ActionKey: "credits",
		})
	default:
		detail := fmt.Sprintf("%d available", credits.available())
		if credits.available() >= 100000 {
			detail = "Unlimited"
		}
		add(AIApplyReadinessItem{
			ID:        "credits",
			Label:     "Credits",
			Status:    "ok",
			Detail:    detail,
			ActionKey: "credits",
		})
	}

	score := 0
	if len(items) > 0 {
		score = (passed * 100) / len(items)
	}
	return AIApplyReadiness{
		Ready:           blockers == 0,
		Score:           score,
		BlockersCount:   blockers,
		WarningsCount:   warnings,
		AnswerCount:     answerCount,
		UnansweredCount: unansweredCount,
		MissingVault:    missingVault,
		Items:           items,
	}
}

// handleAIApplyReadiness returns the standalone readiness summary so the UI
// can refresh launch checks without reloading the full overview payload.
func (h *Handler) handleAIApplyReadiness(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if _, ok := h.aiApplyStore(w, r); !ok {
		return
	}
	vault, err := h.ensureApplyInbox(ctx, p.ID)
	if err != nil {
		if existing, readErr := h.repo.GetApplicantProfile(ctx, p.ID); readErr == nil && existing != nil {
			vault = *existing
		}
	}
	health := h.currentApplyInboxHealth(ctx, &vault, p.Email)
	identity := aiApplyIdentity{
		Email:       vault.ApplyInboxAddress,
		InboxStatus: health.Status,
	}
	runner := h.extensionRunner(ctx, p.ID)
	var credits *creditSnapshot
	if snapshot, err := h.profileCredits(ctx, p); err == nil {
		credits = &snapshot
	}
	readiness := h.buildAIApplyReadiness(ctx, p.ID, &vault, identity, runner, credits, h.aiApplyAIClient(ctx, p) != nil)
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, readiness)
}
