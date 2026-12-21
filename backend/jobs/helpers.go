package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxListOffset          = 10_000
	maxBoardTextRunes      = 200
	maxDirectoryQueryLen   = 120
	maxCatalogPostFieldLen = 500
	annualWorkHours        = 2080
)

var catalogPostFields = []string{"author", "authorUrl", "headline", "publishedAt", "text", "url"}

// titleRolePredictor is the slice of padml.Client kept for optional role classification.
type titleRolePredictor interface {
	Available() bool
	PredictRoles(ctx context.Context, title, department, description string) (string, float64, error)
}

// SetPadML wires the optional role-label predictor.
func (h *Handler) SetPadML(p titleRolePredictor) { h.padml = p }

type handlerBackgroundTasks struct {
	mu      sync.Mutex
	baseCtx context.Context
	closed  bool
	wg      sync.WaitGroup
}

func newHandlerBackgroundTasks() *handlerBackgroundTasks {
	return &handlerBackgroundTasks{}
}

func (h *Handler) backgroundTasks() *handlerBackgroundTasks {
	h.bgMu.Lock()
	defer h.bgMu.Unlock()
	if h.bg == nil {
		h.bg = newHandlerBackgroundTasks()
	}
	return h.bg
}

// AwaitBackgroundTasks binds background tasks to ctx and waits for active tasks
// to exit on server shutdown.
func (h *Handler) AwaitBackgroundTasks(ctx context.Context) {
	if h == nil {
		return
	}
	bg := h.backgroundTasks()
	bg.mu.Lock()
	bg.baseCtx = ctx
	bg.closed = false
	bg.mu.Unlock()

	<-ctx.Done()

	bg.mu.Lock()
	bg.closed = true
	bg.mu.Unlock()
	bg.wg.Wait()
}

func (h *Handler) spawnBackgroundTask(
	timeout time.Duration,
	onDone func(),
	panicLabel string,
	logAttrs []any,
	fn func(context.Context),
) bool {
	bg := h.backgroundTasks()
	bg.mu.Lock()
	base := bg.baseCtx
	if base == nil {
		base = context.Background()
	}
	if bg.closed || base.Err() != nil {
		bg.mu.Unlock()
		return false
	}
	bg.wg.Add(1)
	bg.mu.Unlock()

	go func() {
		defer bg.wg.Done()
		if onDone != nil {
			defer onDone()
		}
		defer func() {
			if rec := recover(); rec != nil {
				attrs := make([]any, 0, len(logAttrs)+2)
				attrs = append(attrs, logAttrs...)
				attrs = append(attrs, "panic", rec)
				slog.Error(panicLabel, attrs...)
			}
		}()
		ctx, cancel := context.WithTimeout(base, timeout)
		defer cancel()
		fn(ctx)
	}()
	return true
}

// inParallel runs the functions at once and returns when all have finished. A
// panic in one is raised again on the caller's goroutine, where the server
// recovers it, instead of ending the process.
func inParallel(fns ...func()) {
	var (
		wg       sync.WaitGroup
		mu       sync.Mutex
		panicked any
	)
	for _, fn := range fns {
		wg.Go(func() {
			defer func() {
				if rec := recover(); rec != nil {
					mu.Lock()
					panicked = rec
					mu.Unlock()
				}
			}()
			fn()
		})
	}
	wg.Wait()
	if panicked != nil {
		panic(panicked)
	}
}

// withDeadlineReserve ends the returned context the given time before ctx's own
// deadline, so slow work leaves room to answer. A context with no deadline, or
// less than twice the reserve left, keeps its own.
func withDeadlineReserve(ctx context.Context, reserve time.Duration) (context.Context, context.CancelFunc) {
	deadline, ok := ctx.Deadline()
	if !ok || time.Until(deadline) < 2*reserve {
		return context.WithCancel(ctx)
	}
	return context.WithDeadline(ctx, deadline.Add(-reserve))
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func pluralSuffix(n int) string {
	if n == 1 {
		return ""
	}
	return "s"
}

func containsFold(list []string, v string) bool {
	for _, item := range list {
		if strings.EqualFold(strings.TrimSpace(item), strings.TrimSpace(v)) {
			return true
		}
	}
	return false
}

func parseBoundedInt(raw string, def, minV, maxV int) int {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return def
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return def
	}
	if n < minV {
		return minV
	}
	if n > maxV {
		return maxV
	}
	return n
}

func pgTimestamptzPtr(v pgtype.Timestamptz) *time.Time {
	if !v.Valid {
		return nil
	}
	t := v.Time.UTC()
	return &t
}

func optUUIDParam(s string) (pgtype.UUID, error) {
	if strings.TrimSpace(s) == "" {
		return pgtype.UUID{}, nil
	}
	return database.ParseUUID(s)
}

func keysetCursorUUID(cursor string) (pgtype.UUID, error) {
	if strings.TrimSpace(cursor) == "" {
		return pgtype.UUID{Valid: true}, nil
	}
	return database.ParseUUID(cursor)
}

func normalizeGlobalCountry(raw string) string {
	c := strings.Join(strings.Fields(raw), " ")
	switch strings.ToLower(c) {
	case "", "all", "global", "worldwide":
		return ""
	}
	if name := resolveCountryName(c); name != "" {
		return name
	}
	if len(c) == 2 {
		if name := jobparse.CountryNameForCode(c); name != "" {
			return name
		}
	}
	return c
}

func jobWorkMode(job JobSummary) string {
	switch job.WorkMode {
	case "remote", "hybrid", "on_site":
		return job.WorkMode
	}
	if job.Remote {
		return "remote"
	}
	return ""
}

func cleanStringList(items []string, limit int) []string {
	out := make([]string, 0, min(len(items), limit))
	seen := map[string]bool{}
	for _, raw := range items {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, clampLen(trimmed, 80))
		if len(out) >= limit {
			break
		}
	}
	return out
}

func trackFromRoles(track string, roles []string) string {
	t := strings.ToLower(strings.TrimSpace(track))
	switch t {
	case "swe", "backend", "frontend", "fullstack", "systems", "ml", "data":
		return t
	}
	joined := " " + strings.ToLower(strings.Join(roles, " ")) + " "
	switch {
	case strings.Contains(joined, "machine learning") || strings.Contains(joined, " ml ") || strings.Contains(joined, " ai "):
		return "ml"
	case strings.Contains(joined, "data") || strings.Contains(joined, "analytics"):
		return "data"
	case strings.Contains(joined, "infra") || strings.Contains(joined, "systems") || strings.Contains(joined, "platform") || strings.Contains(joined, "sre"):
		return "systems"
	case strings.Contains(joined, "backend") || strings.Contains(joined, "api") || strings.Contains(joined, "distributed"):
		return "backend"
	case strings.Contains(joined, "frontend") || strings.Contains(joined, "front-end"):
		return "frontend"
	case strings.Contains(joined, "full") || strings.Contains(joined, "product"):
		return "fullstack"
	default:
		return "swe"
	}
}

// SkillsForJob returns sorted canonical lexicon skill tokens for a posting.
func SkillsForJob(title, department, description string, tags []string) []string {
	set := extractSkills(title, nil)
	extractSkills(department+" "+description, set)
	for _, tag := range tags {
		extractSkills(tag, set)
		if canon := normalizeSkillToken(tag); canon != "" && skillLexicon[canon] {
			set[canon] = true
		}
	}
	out := make([]string, 0, len(set))
	for skill := range set {
		out = append(out, skill)
	}
	sort.Strings(out)
	return out
}

func sanitizeCapturePost(raw json.RawMessage) map[string]string {
	if len(raw) == 0 {
		return nil
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(raw, &object); err != nil || object == nil {
		return nil
	}
	out := make(map[string]string, len(catalogPostFields))
	for _, key := range catalogPostFields {
		value, present := object[key]
		if !present {
			continue
		}
		var text string
		if err := json.Unmarshal(value, &text); err != nil {
			continue
		}
		text = strings.TrimSpace(pgtext.Text(text))
		if text == "" {
			continue
		}
		if key == "authorUrl" || key == "url" {
			canonical, err := canonicalizeExtensionURL(text)
			if err != nil || len(canonical) > maxCatalogPostFieldLen {
				continue
			}
			text = canonical
		} else {
			text = clampLen(text, maxCatalogPostFieldLen)
		}
		out[key] = text
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func extensionDetectionMergeSQL(old, incoming string) string {
	merge := func(a, b string) string {
		return `coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(` + b + `) f where f.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)), '{}'::jsonb) || coalesce((select jsonb_object_agg(f.key, f.value) from jsonb_each(` + a + `) f where f.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)), '{}'::jsonb)`
	}
	oldInsights := `case when jsonb_typeof(` + old + `->'insights')='object' then ` + old + `->'insights' else '{}'::jsonb end`
	newInsights := `case when jsonb_typeof(` + incoming + `->'insights')='object' then ` + incoming + `->'insights' else '{}'::jsonb end`
	skills := func(value string) string {
		return `case when jsonb_typeof(` + value + `->'insights'->'skills')='array' then ` + value + `->'insights'->'skills' else '[]'::jsonb end`
	}
	mergedSkills := `coalesce((select jsonb_agg(value order by value) from (select distinct value from jsonb_array_elements((` + skills(old) + `) || (` + skills(incoming) + `)) where jsonb_typeof(value)='string' and length(value #>> '{}') between 1 and 80 order by value limit 64) skill), '[]'::jsonb)`
	return `(` + merge(old, incoming) + `) || jsonb_build_object('insights', (` + merge(oldInsights, newInsights) + `) || jsonb_build_object('skills',` + mergedSkills + `))`
}
