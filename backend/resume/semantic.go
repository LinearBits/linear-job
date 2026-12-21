package resume

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	maxResumeChunkRunes = 1600
	maxResumeChunks     = 48
)

var (
	emailRe = regexp.MustCompile(`(?i)\b[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}\b`)
	// Candidate phones: require separators, parens, or a leading +, so bare years
	// like 2015-2019 and metrics like 1000000 are not treated as phone numbers.
	phoneRe = regexp.MustCompile(`(?:\+\d{1,3}[\s\-.]*)?(?:\(?\d{2,4}\)?[\s\-.]+\d{3}[\s\-.]+\d{4}|\(?\d{3}\)?[\s\-.]+\d{3}[\s\-.]+\d{4})`)
	urlRe   = regexp.MustCompile(`(?i)\b(?:https?://|www\.)[^\s<>"']+|(?:linkedin|github)\.com/[^\s<>"']+`)
)

// ResumeChunk is derived search context. Mapping remains the editable source of
// truth; chunks and embeddings can be rebuilt whenever that mapping changes.
type ResumeChunk struct {
	Ordinal        int
	Section        string
	SourcePath     string
	Content        string
	TokenCount     int
	ContentHash    string
	Embedding      []float64
	EmbeddingModel string
}

func (c ResumeChunk) EmbeddingDimensions() int { return len(c.Embedding) }

// BuildResumeChunks turns canonical resume sections into compact, stable pieces
// suitable for search and job matching. Contact PII is deliberately excluded.
func BuildResumeChunks(mapping json.RawMessage, rawText string) []ResumeChunk {
	var document Mapping
	parsed := json.Unmarshal(mapping, &document) == nil
	chunks := make([]ResumeChunk, 0, 16)
	add := func(section, sourcePath, content string) {
		content = strings.TrimSpace(content)
		if content == "" || len(chunks) >= maxResumeChunks {
			return
		}
		for part, text := range splitResumeChunkText(content, maxResumeChunkRunes) {
			if len(chunks) >= maxResumeChunks {
				break
			}
			path := sourcePath
			if part > 0 {
				path = fmt.Sprintf("%s#part-%d", sourcePath, part+1)
			}
			sum := sha256.Sum256([]byte(text))
			chunks = append(chunks, ResumeChunk{
				Ordinal:     len(chunks),
				Section:     section,
				SourcePath:  path,
				Content:     text,
				TokenCount:  len(strings.Fields(text)),
				ContentHash: hex.EncodeToString(sum[:]),
			})
		}
	}

	if parsed {
		// Read-only context for tailoring (the target title); no patch writes it.
		add("headline", "contact.headline", strings.Join(nonEmpty(document.Contact.Headline, document.Contact.Tagline), "\n"))
		add("summary", "summary", document.Summary)

		if len(document.Skills) > 0 {
			lines := make([]string, 0, len(document.Skills))
			for _, skill := range document.Skills {
				line := strings.TrimSpace(strings.Join([]string{skill.Name, skill.Category, strings.Join(skill.Tags, ", ")}, " | "))
				if line != "" {
					lines = append(lines, line)
				}
			}
			add("skills", "skills", strings.Join(lines, "\n"))
		}

		for i, experience := range document.Experience {
			header := fmt.Sprintf("%s at %s | %s - %s", experience.Role, experience.Company, experience.Start, experience.End)
			if location := strings.TrimSpace(experience.Location); location != "" {
				header = header + " | " + location
			}
			lines := []string{strings.TrimSpace(header)}
			for _, bullet := range experience.Bullets {
				if text := strings.TrimSpace(bullet.Text); text != "" {
					lines = append(lines, text)
				}
			}
			add("experience", fmt.Sprintf("experience[%d]", i), strings.Join(lines, "\n"))
		}

		for i, project := range document.Projects {
			name := project.Name
			if role := strings.TrimSpace(project.Role); role != "" {
				name = name + " | " + role
			}
			lines := []string{strings.TrimSpace(name + " | " + strings.Join(project.Tags, ", "))}
			for _, bullet := range project.Bullets {
				if text := strings.TrimSpace(bullet.Text); text != "" {
					lines = append(lines, text)
				}
			}
			add("projects", fmt.Sprintf("projects[%d]", i), strings.Join(lines, "\n"))
		}

		for i, education := range document.Education {
			add(
				"education",
				fmt.Sprintf("education[%d]", i),
				strings.TrimSpace(fmt.Sprintf("%s | %s | %s - %s\n%s", education.Degree, education.School, education.Start, education.End, education.Details)),
			)
		}

		if len(document.Certifications) > 0 {
			lines := make([]string, 0, len(document.Certifications))
			for _, certification := range document.Certifications {
				lines = append(lines, certification.Display())
			}
			add("certifications", "certifications", strings.Join(lines, "\n"))
		}
		add("awards", "awards", strings.Join(document.Awards, "\n"))
		add("publications", "publications", strings.Join(document.Publications, "\n"))
		add("languages", "languages", strings.Join(document.Languages, ", "))
	}

	if len(chunks) == 0 && parsed {
		add("source", "rawText", resumeSemanticFallback(rawText, document.Contact))
	}
	return chunks
}

// resumeSemanticFallback keeps only content below a recognised resume section
// heading and strips contact values before raw text can enter search or an
// embedding request. Unstructured text without a section boundary is omitted:
// preserving semantic coverage is not worth indexing an unknown contact block.
func resumeSemanticFallback(rawText string, contact Contact) string {
	contactValues := []string{contact.Name, contact.Email, contact.Phone, contact.Location}
	contactValues = append(contactValues, contact.Links...)
	for i := range contactValues {
		contactValues[i] = strings.ToLower(strings.TrimSpace(contactValues[i]))
	}

	started := false
	lines := make([]string, 0, 16)
	for _, rawLine := range strings.Split(rawText, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if looksLikeSectionHeader(line) {
			started = true
			continue
		}
		if !started {
			continue
		}

		lower := strings.ToLower(line)
		containsKnownContact := false
		for _, value := range contactValues {
			if value == "" || value == "resume" {
				continue
			}
			if strings.Contains(lower, value) {
				containsKnownContact = true
				break
			}
		}
		if containsKnownContact {
			continue
		}

		line = emailRe.ReplaceAllString(line, " ")
		line = phoneRe.ReplaceAllString(line, " ")
		line = urlRe.ReplaceAllString(line, " ")
		line = strings.Join(strings.Fields(line), " ")
		if line != "" {
			lines = append(lines, line)
		}
	}
	return strings.Join(lines, "\n")
}

func splitResumeChunkText(text string, maxRunes int) []string {
	if maxRunes < 1 || utf8.RuneCountInString(text) <= maxRunes {
		return []string{text}
	}
	words := strings.Fields(text)
	parts := make([]string, 0, 2)
	var current strings.Builder
	for _, word := range words {
		wordRunes := utf8.RuneCountInString(word)
		if current.Len() > 0 && utf8.RuneCountInString(current.String())+1+wordRunes > maxRunes {
			parts = append(parts, current.String())
			current.Reset()
		}
		if current.Len() > 0 {
			current.WriteByte(' ')
		}
		if wordRunes > maxRunes {
			runes := []rune(word)
			for len(runes) > maxRunes {
				current.WriteString(string(runes[:maxRunes]))
				parts = append(parts, current.String())
				current.Reset()
				runes = runes[maxRunes:]
			}
			current.WriteString(string(runes))
			continue
		}
		current.WriteString(word)
	}
	if current.Len() > 0 {
		parts = append(parts, current.String())
	}
	return parts
}

func ApplyResumeEmbeddings(chunks []ResumeChunk, vectors [][]float64, model string) []ResumeChunk {
	if len(chunks) != len(vectors) {
		return chunks
	}
	for i := range chunks {
		chunks[i].Embedding = vectors[i]
		chunks[i].EmbeddingModel = model
	}
	return chunks
}

func nonEmpty(values ...string) []string {
	out := make([]string, 0, len(values))
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			out = append(out, value)
		}
	}
	return out
}
