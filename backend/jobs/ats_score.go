package jobs

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// maxATSScoreBody bounds the request body: a résumé mapping (JSON) plus a pasted
// job description. Generous enough for a full mapping and a long JD, small enough
// to reject an abusive payload.
const maxATSScoreBody = 512 << 10 // 512 KiB

// maxJDChars caps the pasted job-description length fed to the scorer so a giant
// paste cannot blow up tokenization cost. Trimming is rune-safe.
const maxJDChars = 24000

// handleATSScore scores a résumé mapping against a pasted job description using
// the same deterministic engine that powers hub job-vs-résumé matching, but
// driven by free-text JD input instead of a tracked job row. It is intentionally
// open to any session (including anonymous guests) and never touches the DB or a
// billable AI call — the score is a free, instant surface inside the résumé
// builder ("paste a JD → get a score → see missing keywords").
func (h *Handler) handleATSScore(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSession(w, r)
	if !ok {
		return
	}

	var body struct {
		Mapping        json.RawMessage `json:"mapping"`
		JobTitle       string          `json:"jobTitle"`
		JobDescription string          `json:"jobDescription"`
		// Semantic opts into an embedding pass that credits paraphrased matches.
		// Best-effort and Pro/BYOK-gated; the deterministic score is the fallback.
		Semantic bool `json:"semantic"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, maxATSScoreBody)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if len(body.Mapping) == 0 {
		httputil.WriteErr(w, http.StatusBadRequest, "mapping required")
		return
	}
	// The scorer reads only object fields; reject a non-object mapping up front so
	// a stray array/scalar can't silently score as an empty résumé.
	var obj map[string]any
	if err := json.Unmarshal(body.Mapping, &obj); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid mapping")
		return
	}
	jd := strings.TrimSpace(body.JobDescription)
	if jd == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "jobDescription required")
		return
	}
	jd = clampChars(jd, maxJDChars)

	// Title-weighted skills and role alignment both key off JobMatchData.Title, so
	// pass an explicit title when the user supplies one; otherwise the description
	// alone still yields a meaningful skill-overlap score.
	result := scoreFit(newResumeMatcher(body.Mapping), JobMatchData{
		Title:       strings.TrimSpace(body.JobTitle),
		Description: jd,
	}, 0).Result()

	// Optional semantic layer: Pro/BYOK only, best-effort, purely additive. Any
	// failure leaves the deterministic result untouched and surfaces why via
	// semanticSkipped so the UI does not imply embeddings ran.
	if body.Semantic {
		if p == nil || p.IsAnonymous {
			result.SemanticSkipped = "sign_in_required"
		} else {
			ai, err := h.resolveAIFeatureClient(r.Context(), p.ID, FeatureResume, ModeBackground)
			switch {
			case err != nil || ai == nil || !ai.Enabled():
				if !h.hasEntitlement(r.Context(), p, entitlement.FlagAIResume) {
					result.SemanticSkipped = "entitlement_required"
				} else {
					result.SemanticSkipped = "ai_unavailable"
				}
			case !ai.IsPersonal() && !h.hasEntitlement(r.Context(), p, entitlement.FlagAIResume):
				result.SemanticSkipped = "entitlement_required"
			default:
				covered, serr := semanticallyCoveredSkills(
					r.Context(), ai, resumePhrasesForSemantic(body.Mapping), result.MissingSkills,
				)
				if serr != nil {
					result.SemanticSkipped = "embeddings_failed"
				} else if len(covered) > 0 {
					result = blendSemantic(result, covered)
					result.ScorerVersion = scorerLexiconSemanticV1
				}
			}
		}
	}
	result.SemanticMatches = computeLocalSemanticBulletMatches(body.Mapping, result)

	httputil.WriteJSON(w, http.StatusOK, result)
}

// clampChars returns s limited to at most max runes, never splitting a multibyte
// rune. Returns "" for a non-positive max.
func clampChars(s string, max int) string {
	if max <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}
