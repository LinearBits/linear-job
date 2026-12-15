package resumefocus

import (
	"hash/fnv"
	"math"
	"strconv"
	"strings"
	"unicode"
)

const (
	// LocalSemanticEmbeddingModel is the deterministic 256-dim semantic vector
	// model used whenever an external embedding endpoint is unavailable or before
	// background neural indexing completes.
	LocalSemanticEmbeddingModel = "local-semantic-v1"
	LocalSemanticEmbeddingDims  = 256
)

var TechSynonyms = map[string]string{
	"k8s":        "kubernetes",
	"kube":       "kubernetes",
	"golang":     "go",
	"postgres":   "postgresql",
	"pg":         "postgresql",
	"mongo":      "mongodb",
	"js":         "javascript",
	"ts":         "typescript",
	"py":         "python",
	"reactjs":    "react",
	"react.js":   "react",
	"nextjs":     "next.js",
	"vuejs":      "vue",
	"nodejs":     "node.js",
	"node":       "node.js",
	"expressjs":  "express",
	"nestjs":     "nest.js",
	"cicd":       "ci/cd",
	"ml":         "machine learning",
	"llm":        "large language model",
	"llms":       "large language model",
	"genai":      "generative ai",
	"rag":        "retrieval augmented generation",
	"aws":        "amazon web services",
	"gcp":        "google cloud",
	"o11y":       "observability",
	"otel":       "opentelemetry",
	"tf":         "terraform",
	"springboot": "spring boot",
}

// ComputeLocalSemanticEmbedding produces a deterministic 256-dimensional
// L2-normalized semantic vector from text using signed multi-hash projections
// over word stems, canonical tech synonyms, bigrams, and character n-grams.
func ComputeLocalSemanticEmbedding(text string) []float64 {
	vec := make([]float64, LocalSemanticEmbeddingDims)
	tokens := TokenizeSemanticTerms(text)
	if len(tokens) == 0 {
		return vec
	}

	addFeature := func(feature string, weight float64) {
		if feature == "" || weight == 0 {
			return
		}
		h1 := fnv64("f1:" + feature)
		h2 := fnv64("f2:" + feature)
		idx1 := int(h1 % uint64(LocalSemanticEmbeddingDims))
		idx2 := int(h2 % uint64(LocalSemanticEmbeddingDims))
		sign1 := 1.0
		if (h1>>32)&1 == 1 {
			sign1 = -1.0
		}
		sign2 := 1.0
		if (h2>>32)&1 == 1 {
			sign2 = -1.0
		}
		vec[idx1] += sign1 * weight
		vec[idx2] += sign2 * (weight * 0.65)
	}

	for i, tok := range tokens {
		canonical := tok
		if syn, ok := TechSynonyms[tok]; ok {
			parts := strings.Fields(syn)
			if len(parts) == 1 {
				canonical = parts[0]
			} else {
				for _, part := range parts {
					addFeature("w:"+part, 2.2)
				}
			}
		}
		weight := 1.4
		if IsHighSignalToken(canonical) || IsHighSignalToken(tok) {
			weight = 2.6
		}
		addFeature("w:"+canonical, weight)
		stem := StemToken(canonical)
		if stem != canonical && len(stem) >= 3 {
			addFeature("s:"+stem, weight*0.85)
		}
		if i+1 < len(tokens) {
			addFeature("b:"+canonical+"_"+tokens[i+1], 0.9)
		}
		runes := []rune(canonical)
		if len(runes) >= 4 {
			for j := 0; j+3 <= len(runes) && j < 10; j++ {
				addFeature("g:"+string(runes[j:j+3]), 0.25)
			}
		}
	}

	var normSq float64
	for _, v := range vec {
		normSq += v * v
	}
	if normSq == 0 {
		return vec
	}
	invNorm := 1.0 / math.Sqrt(normSq)
	for i := range vec {
		vec[i] = math.Round(vec[i]*invNorm*1e6) / 1e6
	}
	return vec
}

// CosineSimilarity computes the cosine similarity between two equal-length vectors.
func CosineSimilarity(a, b []float64) float64 {
	if len(a) == 0 || len(a) != len(b) {
		return 0
	}
	var dot, normA, normB float64
	for i := range a {
		dot += a[i] * b[i]
		normA += a[i] * a[i]
		normB += b[i] * b[i]
	}
	if normA == 0 || normB == 0 {
		return 0
	}
	return dot / (math.Sqrt(normA) * math.Sqrt(normB))
}

func fnv64(s string) uint64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte(s))
	return h.Sum64()
}

func TokenizeSemanticTerms(text string) []string {
	text = strings.ToLower(text)
	var tokens []string
	var buf strings.Builder
	flush := func() {
		if buf.Len() == 0 {
			return
		}
		tok := strings.Trim(buf.String(), "._/-")
		buf.Reset()
		if len(tok) >= 2 && !isStopword(tok) {
			tokens = append(tokens, tok)
		}
	}
	for _, r := range text {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '+' || r == '#' || r == '.' || r == '/' || r == '-' {
			buf.WriteRune(r)
		} else {
			flush()
		}
	}
	flush()
	return tokens
}

func StemToken(tok string) string {
	for _, suffix := range []string{"ing", "tion", "ment", "ed", "es", "s"} {
		if len(tok) > len(suffix)+3 && strings.HasSuffix(tok, suffix) {
			return strings.TrimSuffix(tok, suffix)
		}
	}
	return tok
}

func LexicalOverlapScore(queryTerms, docTerms []string) float64 {
	if len(queryTerms) == 0 || len(docTerms) == 0 {
		return 0
	}
	docSet := make(map[string]bool, len(docTerms)*2)
	for _, dt := range docTerms {
		docSet[dt] = true
		docSet[StemToken(dt)] = true
		if syn, ok := TechSynonyms[dt]; ok {
			docSet[syn] = true
		}
	}
	hits := 0.0
	for _, qt := range queryTerms {
		if docSet[qt] || docSet[StemToken(qt)] {
			hits += 1.0
			continue
		}
		if syn, ok := TechSynonyms[qt]; ok && docSet[syn] {
			hits += 0.9
		}
	}
	return math.Min(1.0, hits/float64(len(queryTerms)))
}

func IsHighSignalToken(tok string) bool {
	if _, ok := TechSynonyms[tok]; ok {
		return true
	}
	if _, err := strconv.Atoi(strings.TrimRight(tok, "%xX+$kKmMbB")); err == nil {
		return true
	}
	switch tok {
	case "go", "rust", "python", "typescript", "javascript", "java", "kotlin", "swift", "c++", "c#", "sql",
		"react", "next.js", "vue", "angular", "svelte", "node.js", "django", "fastapi", "spring", "rails",
		"postgresql", "mysql", "mongodb", "redis", "kafka", "elasticsearch", "spark", "airflow", "dbt", "snowflake",
		"aws", "gcp", "azure", "kubernetes", "docker", "terraform", "ci/cd", "graphql", "grpc", "microservices",
		"architected", "engineered", "scaled", "reduced", "increased", "launched", "spearheaded", "latency", "throughput":
		return true
	default:
		return false
	}
}

func isStopword(tok string) bool {
	switch tok {
	case "the", "and", "for", "with", "that", "this", "from", "into", "over", "under", "your", "our", "are", "was", "were", "has", "have", "had":
		return true
	default:
		return false
	}
}
