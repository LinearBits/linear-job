package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// SubmissionProofResponse is returned by GET /api/jobs/ai-apply/runs/{id}/proof.
type SubmissionProofResponse struct {
	RunID               string     `json:"runId"`
	ApplicationID       string     `json:"applicationId"`
	ProfileID           string     `json:"profileId"`
	RoleTitle           string     `json:"roleTitle"`
	Company             string     `json:"company"`
	Channel             string     `json:"channel"`
	AtsProvider         string     `json:"atsProvider"`
	ConfirmationCode    string     `json:"confirmationCode"`
	ConfirmationURL     string     `json:"confirmationUrl,omitempty"`
	ConfirmationSnippet string     `json:"confirmationSnippet,omitempty"`
	SubmittedAt         *time.Time `json:"submittedAt,omitempty"`
	CapturedAt          *time.Time `json:"capturedAt,omitempty"`
	Attempts            int        `json:"attempts"`
	StepCount           int        `json:"stepCount"`
	AnsweredCount       int        `json:"answeredCount"`
	// Verified is true only when the employer's side confirmed the submission
	// (see submissionEvidence); the hash and token below only make the receipt
	// tamper-evident and prove nothing about the employer.
	Verified bool `json:"verified"`
	// Evidence names what the receipt rests on: employer_confirmation,
	// email_sent, self_reported or none.
	Evidence          string `json:"evidence"`
	ProofHash         string `json:"proofHash"`
	VerificationToken string `json:"verificationToken"`
	AuditDigest       string `json:"auditDigest"`
}

// buildSubmissionProofRecord computes the proof digest and audit payload for a
// submitted run. The digest is a plain SHA-256 of the run's record: it shows
// the record has not changed since capture, but anyone can recompute it, so
// it is not a signature. The JSON keeps its proofSignature field name.
func (h *Handler) buildSubmissionProofRecord(ctx context.Context, profileID string, run *AIApplyRun, confirmationURL, confirmationSnippet string) (AIApplySubmissionProofRecord, int, int) {
	stepCount := len(run.Steps)
	stepsJSON, _ := json.Marshal(run.Steps)
	stepsSum := sha256.Sum256(stepsJSON)
	stepsHash := hex.EncodeToString(stepsSum[:])

	answerCount := 0
	answeredCount := 0
	answersHash := ""
	if ls, ok := h.learningStore(); ok {
		if answers, err := ls.ListRunAnswers(ctx, profileID, run.ID); err == nil {
			answerCount = len(answers)
			answeredCount = countAnsweredRunAnswers(answers)
			answersJSON, _ := json.Marshal(answers)
			ansSum := sha256.Sum256(answersJSON)
			answersHash = hex.EncodeToString(ansSum[:])
		}
	}

	capturedAt := time.Now().UTC()
	if run.ProofCapturedAt != nil && !run.ProofCapturedAt.IsZero() {
		capturedAt = run.ProofCapturedAt.UTC()
	} else if run.FinishedAt != nil && !run.FinishedAt.IsZero() {
		capturedAt = run.FinishedAt.UTC()
	}

	cleanURL := stripQuery(confirmationURL)
	if cleanURL == "" {
		cleanURL = stripQuery(run.ConfirmationURL)
	}
	if cleanURL == "" && run.Channel == "email" {
		cleanURL = run.ApplyURL
	}
	snippet := clampLen(strings.TrimSpace(firstNonBlank(confirmationSnippet, run.ConfirmationSnippet, run.Confirmation)), 1000)

	payloadObj := map[string]any{
		"version":             1,
		"channel":             firstNonBlank(run.Channel, "browser"),
		"atsProvider":         firstNonBlank(run.ATSProvider, "generic"),
		"siteKey":             run.SiteKey,
		"confirmationUrl":     cleanURL,
		"confirmationSnippet": snippet,
		"stepCount":           stepCount,
		"stepsHash":           stepsHash,
		"answerCount":         answerCount,
		"answeredCount":       answeredCount,
		"answersHash":         answersHash,
		"capturedAt":          capturedAt.Format(time.RFC3339Nano),
	}
	payloadBytes, _ := json.Marshal(payloadObj)

	canonical := fmt.Sprintf("%s|%s|%s|%s|%s|%s|%s|%d|%s|%s|%s",
		run.ID,
		run.ApplicationID,
		profileID,
		firstNonBlank(run.Channel, "browser"),
		run.ATSProvider,
		run.Confirmation,
		run.Status,
		run.Attempts,
		cleanURL,
		stepsHash,
		answersHash,
	)
	hashBytes := sha256.Sum256([]byte(canonical))
	proofHash := hex.EncodeToString(hashBytes[:])

	tokenBytes := sha256.Sum256([]byte(proofHash + "|" + profileID + "|linearbits-verifiable-receipt"))
	verificationToken := "LB-PROOF-" + hex.EncodeToString(tokenBytes[:16])

	return AIApplySubmissionProofRecord{
		ConfirmationURL:     cleanURL,
		ConfirmationSnippet: snippet,
		ProofHash:           proofHash,
		ProofSignature:      verificationToken,
		CapturedAt:          capturedAt,
		Payload:             payloadBytes,
	}, stepCount, answeredCount
}

// countAnsweredRunAnswers counts the form fields the run actually filled; the
// recorded rows also hold the fields it left blank (source "none").
func countAnsweredRunAnswers(answers []RunAnswer) int {
	n := 0
	for _, a := range answers {
		if strings.TrimSpace(a.Answer) != "" {
			n++
		}
	}
	return n
}

// submissionEvidence names what a submitted run's receipt rests on. Only the
// runner capturing the employer's confirmation (a code, the confirmation page
// URL or its text) is evidence from the employer's side; an email relay proves
// the message left our provider, and a run the candidate finished by hand is
// their own word.
func submissionEvidence(run *AIApplyRun) string {
	switch {
	case run.Reason == "finished by you":
		return "self_reported"
	case run.Channel == "email":
		return "email_sent"
	case strings.TrimSpace(run.Confirmation) != "" || strings.TrimSpace(run.ConfirmationURL) != "" ||
		strings.TrimSpace(run.ConfirmationSnippet) != "":
		return "employer_confirmation"
	}
	return "none"
}

// persistRunSubmissionProof stores the proof digest on a submitted run.
func (h *Handler) persistRunSubmissionProof(ctx context.Context, store aiApplyStore, profileID string, run *AIApplyRun, confirmationURL, confirmationSnippet string) *AIApplyRun {
	if run == nil || run.Status != aiRunSubmitted {
		return run
	}
	record, _, _ := h.buildSubmissionProofRecord(ctx, profileID, run, confirmationURL, confirmationSnippet)
	if ps, ok := store.(aiApplyProofStore); ok {
		if err := ps.SaveAIApplySubmissionProof(ctx, profileID, run.ID, record); err != nil {
			slog.WarnContext(ctx, "jobs: saving AI Apply submission proof failed", "profile", profileID, "run", run.ID, "error", err)
			return run
		}
		if refreshed, err := store.GetAIApplyRun(ctx, profileID, run.ID); err == nil && refreshed != nil {
			return refreshed
		}
	}
	run.ConfirmationURL = record.ConfirmationURL
	run.ConfirmationSnippet = record.ConfirmationSnippet
	run.ProofHash = record.ProofHash
	run.ProofSignature = record.ProofSignature
	run.ProofCapturedAt = &record.CapturedAt
	run.ProofPayload = record.Payload
	return run
}

// handleAIApplySubmissionProof returns the persisted (or deterministically verified) proof receipt for a submitted run.
func (h *Handler) handleAIApplySubmissionProof(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}

	runID := r.PathValue("id")
	if runID == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "missing run ID")
		return
	}

	run, err := store.GetAIApplyRun(ctx, p.ID, runID)
	if err != nil || run == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "run not found")
		return
	}
	if run.Status != aiRunSubmitted {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "submission proof is only available for submitted runs")
		return
	}

	record, stepCount, answerCount := h.buildSubmissionProofRecord(ctx, p.ID, run, run.ConfirmationURL, run.ConfirmationSnippet)
	proofHash := firstNonBlank(run.ProofHash, record.ProofHash)
	verificationToken := firstNonBlank(run.ProofSignature, record.ProofSignature)
	capturedAt := run.ProofCapturedAt
	if capturedAt == nil {
		t := record.CapturedAt
		capturedAt = &t
	}
	evidence := submissionEvidence(run)

	if len(run.ProofPayload) > 0 {
		// Receipts saved before answeredCount existed only hold answerCount,
		// which counted every recorded field, filled or not; those fall back
		// to counting the run's answers now.
		var savedPayload struct {
			StepCount     int  `json:"stepCount"`
			AnsweredCount *int `json:"answeredCount"`
		}
		if json.Unmarshal(run.ProofPayload, &savedPayload) == nil {
			if savedPayload.StepCount > 0 {
				stepCount = savedPayload.StepCount
			}
			if savedPayload.AnsweredCount != nil {
				answerCount = *savedPayload.AnsweredCount
			}
		}
	}

	roleTitle := firstNonBlank(run.JobTitle, "Role Application")
	company := firstNonBlank(run.JobCompany, "Employer")
	channelLabel := "browser runner"
	if run.Channel == "email" {
		channelLabel = "email relay"
	}
	attempts := max(1, run.TotalAttempts, run.Attempts)

	auditDigest := fmt.Sprintf(
		"Submitted %s at %s via %s (%s) in %d attempt(s). %d execution step(s) and %d form answer(s) included in SHA-256 receipt.",
		roleTitle,
		company,
		firstNonBlank(run.ATSProvider, "employer ATS"),
		channelLabel,
		attempts,
		stepCount,
		answerCount,
	)

	httputil.WriteJSON(w, http.StatusOK, SubmissionProofResponse{
		RunID:               run.ID,
		ApplicationID:       run.ApplicationID,
		ProfileID:           p.ID,
		RoleTitle:           roleTitle,
		Company:             company,
		Channel:             firstNonBlank(run.Channel, "browser"),
		AtsProvider:         run.ATSProvider,
		ConfirmationCode:    run.Confirmation,
		ConfirmationURL:     firstNonBlank(run.ConfirmationURL, record.ConfirmationURL),
		ConfirmationSnippet: firstNonBlank(run.ConfirmationSnippet, record.ConfirmationSnippet),
		SubmittedAt:         run.FinishedAt,
		CapturedAt:          capturedAt,
		Attempts:            attempts,
		StepCount:           stepCount,
		AnsweredCount:       answerCount,
		Verified:            evidence == "employer_confirmation",
		Evidence:            evidence,
		ProofHash:           proofHash,
		VerificationToken:   verificationToken,
		AuditDigest:         auditDigest,
	})
}
