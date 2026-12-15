package jobs

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strings"

	"github.com/LinearBits/linear-job/internal/resumefocus"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// semanticThreshold is the cosine-similarity cutoff at which a résumé phrase is
// judged to paraphrase a JD skill. Tuned conservative so the layer only *adds*
// credit for genuinely close matches.
const semanticThreshold = 0.62

// maxSemanticPhrases caps how many résumé phrases we embed, to bound cost/latency.
const maxSemanticPhrases = 60

func cosine(a, b []float64) float64 {
	if len(a) == 0 || len(a) != len(b) {
		return 0
	}
	var dot, na, nb float64
	for i := range a {
		dot += a[i] * b[i]
		na += a[i] * a[i]
		nb += b[i] * b[i]
	}
	if na == 0 || nb == 0 {
		return 0
	}
	return dot / (math.Sqrt(na) * math.Sqrt(nb))
}

// resumePhrasesForSemantic pulls short, embeddable phrases from a résumé mapping:
// skill names and experience/project bullet texts.
func resumePhrasesForSemantic(mapping json.RawMessage) []string {
	var m struct {
		Skills []struct {
			Name string `json:"name"`
		} `json:"skills"`
		Experience []struct {
			Role    string `json:"role"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"experience"`
		Projects []struct {
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"projects"`
	}
	if err := json.Unmarshal(mapping, &m); err != nil {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	add := func(s string) {
		s = strings.TrimSpace(s)
		if s == "" || seen[strings.ToLower(s)] {
			return
		}
		seen[strings.ToLower(s)] = true
		out = append(out, s)
	}
	for _, s := range m.Skills {
		add(s.Name)
	}
	for _, e := range m.Experience {
		add(e.Role)
		for _, b := range e.Bullets {
			add(b.Text)
		}
	}
	for _, p := range m.Projects {
		for _, b := range p.Bullets {
			add(b.Text)
		}
	}
	if len(out) > maxSemanticPhrases {
		out = out[:maxSemanticPhrases]
	}
	return out
}

// semanticallyCoveredSkills embeds the résumé phrases and the JD's missing skills
// and returns the missing skills that are semantically covered by some phrase.
// A nil/empty result (or any error) means "no semantic boost" — callers keep the
// deterministic score.
func semanticallyCoveredSkills(ctx context.Context, ai *resumeopenai.Client, phrases, missing []string) ([]string, error) {
	if ai == nil || len(phrases) == 0 || len(missing) == 0 {
		return nil, nil
	}
	inputs := append(append([]string{}, phrases...), missing...)
	vecs, err := ai.Embed(ctx, inputs)
	if err != nil {
		return nil, err
	}
	phraseVecs := vecs[:len(phrases)]
	missingVecs := vecs[len(phrases):]

	var covered []string
	for i, mv := range missingVecs {
		best := 0.0
		for _, pv := range phraseVecs {
			if s := cosine(mv, pv); s > best {
				best = s
			}
		}
		if best >= semanticThreshold {
			covered = append(covered, missing[i])
		}
	}
	sort.Strings(covered)
	return covered, nil
}

// blendSemantic moves semantically-covered skills out of the gap list into
// SemanticallyCovered and nudges the score partway toward closing those gaps.
// Pure and deterministic given its inputs.
func blendSemantic(base MatchResult, covered []string) MatchResult {
	if len(covered) == 0 {
		return base
	}
	coveredSet := map[string]bool{}
	for _, c := range covered {
		coveredSet[c] = true
	}
	remaining := make([]string, 0, len(base.MissingSkills))
	for _, s := range base.MissingSkills {
		if !coveredSet[s] {
			remaining = append(remaining, s)
		}
	}
	base.MissingSkills = remaining
	base.SemanticallyCovered = covered

	// Partial credit: move the score halfway toward what it would be if the
	// covered gaps were fully matched, proportional to how many gaps they close.
	if base.RequirementCount > 0 {
		frac := float64(len(covered)) / float64(base.RequirementCount)
		bump := int(math.Round(frac * float64(100-base.Score) * 0.5))
		base.Score += bump
		if base.Score > 100 {
			base.Score = 100
		}
		// Verdict/Summary/SkillScore are derived from the score, so re-derive them
		// — otherwise the response reports e.g. 78 alongside a "Stretch" verdict
		// and a summary describing the pre-blend gaps.
		base.SkillScore = base.Score
		base.Verdict = verdictForScore(base.Score)
		base.Summary = summaryForScore(base.Score)
	}
	return base
}

// computeLocalSemanticBulletMatches maps the top JD requirements and skills to
// the best-matching résumé bullet or summary sentence using deterministic 256-dim
// semantic vectors.
func computeLocalSemanticBulletMatches(mapping json.RawMessage, res MatchResult) []SemanticBulletMatch {
	var m struct {
		Summary    string `json:"summary"`
		Experience []struct {
			Role    string `json:"role"`
			Company string `json:"company"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"experience"`
		Projects []struct {
			Name    string `json:"name"`
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"projects"`
	}
	if err := json.Unmarshal(mapping, &m); err != nil {
		return nil
	}

	type candidateBullet struct {
		text    string
		section string
		vec     []float64
	}
	var bullets []candidateBullet
	if s := strings.TrimSpace(m.Summary); s != "" {
		bullets = append(bullets, candidateBullet{
			text:    s,
			section: "Summary",
			vec:     resumefocus.ComputeLocalSemanticEmbedding(s),
		})
	}
	for _, e := range m.Experience {
		sec := strings.TrimSpace(e.Role)
		if e.Company != "" {
			sec = strings.TrimSpace(sec + " · " + e.Company)
		}
		if sec == "" {
			sec = "Experience"
		}
		for _, b := range e.Bullets {
			txt := strings.TrimSpace(b.Text)
			if txt == "" {
				continue
			}
			bullets = append(bullets, candidateBullet{
				text:    txt,
				section: sec,
				vec:     resumefocus.ComputeLocalSemanticEmbedding(sec + " " + txt),
			})
		}
	}
	for _, p := range m.Projects {
		sec := strings.TrimSpace(p.Name)
		if sec == "" {
			sec = "Projects"
		}
		for _, b := range p.Bullets {
			txt := strings.TrimSpace(b.Text)
			if txt == "" {
				continue
			}
			bullets = append(bullets, candidateBullet{
				text:    txt,
				section: sec,
				vec:     resumefocus.ComputeLocalSemanticEmbedding(sec + " " + txt),
			})
		}
	}
	if len(bullets) == 0 {
		return nil
	}

	var targets []string
	seen := map[string]bool{}
	addTarget := func(t string) {
		t = strings.TrimSpace(t)
		key := strings.ToLower(t)
		if t == "" || seen[key] || len(targets) >= 8 {
			return
		}
		seen[key] = true
		targets = append(targets, t)
	}
	for _, req := range res.Requirements {
		addTarget(req.Label)
	}
	for _, sk := range res.MatchedSkills {
		addTarget(sk)
	}
	for _, sk := range res.SemanticallyCovered {
		addTarget(sk)
	}
	for _, sk := range res.MissingSkills {
		addTarget(sk)
	}

	var out []SemanticBulletMatch
	for _, target := range targets {
		tVec := resumefocus.ComputeLocalSemanticEmbedding(target)
		bestSim := 0.0
		bestBullet := candidateBullet{}
		tLower := strings.ToLower(target)
		for _, cand := range bullets {
			sim := resumefocus.CosineSimilarity(tVec, cand.vec)
			if strings.Contains(strings.ToLower(cand.text), tLower) {
				sim = math.Max(sim, 0.84)
			}
			if sim > bestSim {
				bestSim = sim
				bestBullet = cand
			}
		}
		if bestSim >= 0.18 && bestBullet.text != "" {
			out = append(out, SemanticBulletMatch{
				Requirement:   target,
				MatchedBullet: bestBullet.text,
				Section:       bestBullet.section,
				Similarity:    math.Round(bestSim*100) / 100,
			})
		}
	}
	return out
}
