package ingest

import (
	"context"
	"errors"
	"log/slog"
	"maps"
	"regexp"
	"strings"
	"sync"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/jackc/pgx/v5"
)

// discoverPerPass bounds how many new boards one feed poll may register, so a
// feed full of new links grows the poll set gradually.
const discoverPerPass = 100

// discoveredBoardFailureLimit is how many polls in a row a discovered board
// may fail before ingest stops polling it (see recordPollHealth).
const discoveredBoardFailureLimit = 5

var discoverSlugRe = regexp.MustCompile(`[^a-z0-9]+`)

func discoverSlug(name string) string {
	return strings.Trim(discoverSlugRe.ReplaceAllString(strings.ToLower(name), "-"), "-")
}

type discoveredBoard struct {
	ref  ATSBoardRef
	name string
}

// boardsToDiscover lists the distinct public ATS boards a feed's postings
// link to, skipping postings the market or tech-role filter would drop: a
// board is worth polling when its employer hires for what the board keeps.
func boardsToDiscover(jobs []CompanyJob, disabledProviders map[string]bool) []discoveredBoard {
	settings := CurrentSettings()
	seen := map[string]bool{}
	var out []discoveredBoard
	for _, cj := range jobs {
		ref, ok := ParseATSBoardURL(cj.Job.ApplyURL)
		if !ok || !IsATSProvider(ref.Provider) || disabledProviders[ref.Provider] || !ValidBoardToken(ref.Provider, ref.Token) {
			continue
		}
		if ITOnly() && !settings.KeepsCategory(roles.Classify(cj.Job.Title, cj.Job.Department)) {
			continue
		}
		// A board found through an out-of-market posting would be polled
		// forever for nothing the market keeps.
		if len(filterMarket([]RawJob{cj.Job})) == 0 {
			continue
		}
		key := ref.Provider + "/" + strings.ToLower(ref.Token)
		if seen[key] {
			continue
		}
		seen[key] = true
		name := normalizeCompanyName(cj.CompanyName)
		if name == "" || strings.EqualFold(name, "unknown") {
			name = ref.NameHint
		}
		out = append(out, discoveredBoard{ref: ref, name: name})
	}
	return out
}

// DiscoverBoards registers, for polling, the public ATS boards a feed's
// postings link to and that no company row polls yet. The board then gets its
// complete listing ingested by the ATS loop instead of the feed's sample. It
// returns how many boards it registered.
func DiscoverBoards(ctx context.Context, db *database.DB, source string, jobs []CompanyJob) int {
	if db == nil || !CurrentSettings().AutoDiscoverBoards || len(jobs) == 0 {
		return 0
	}
	if err := enqueuePublisherDiscovery(ctx, db, source, jobs); err != nil {
		slog.Warn("jobs: publisher discovery enqueue failed", "source", source, "error", err)
	}
	disabled := DisabledATSProviders(ctx, db)
	added := 0
	for _, board := range boardsToDiscover(jobs, disabled) {
		if added >= discoverPerPass || ctx.Err() != nil {
			break
		}
		id, err := registerDiscoveredBoard(ctx, db, source, board)
		if err != nil {
			slog.Warn("jobs: board discovery failed", "source", source, "provider", board.ref.Provider, "token", board.ref.Token, "error", err)
			continue
		}
		if id == "" {
			continue
		}
		added++
		ResolveBoardBestEffort(ctx, db, id)
	}
	if added > 0 {
		slog.Info("jobs: discovered ATS boards", "source", source, "added", added)
	}
	return added
}

// registerDiscoveredBoard inserts one board unless the provider+token is
// already a company row. The employer's name is the slug; a slug already taken
// by another row falls back to "{name}-{provider}". It returns "" when the
// board was already known or both slugs are taken.
func registerDiscoveredBoard(ctx context.Context, db *database.DB, source string, board discoveredBoard) (string, error) {
	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	// Feed discovery and application discovery can find the same ATS tenant
	// simultaneously under different employer labels.
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('job-board:' || $1 || ':' || lower($2), 0))`, board.ref.Provider, board.ref.Token); err != nil {
		return "", err
	}
	var exists bool
	if err := tx.QueryRow(ctx, `
select exists(
  select 1 from linear_job.jobtrace_companies
  where ats_provider = $1 and lower(board_token) = lower($2)
)`, board.ref.Provider, board.ref.Token).Scan(&exists); err != nil {
		return "", err
	}
	if exists {
		return "", nil
	}
	base := discoverSlug(board.name)
	if base == "" {
		base = discoverSlug(board.ref.Token)
	}
	if base == "" {
		return "", nil
	}
	for _, slug := range []string{base, base + "-" + board.ref.Provider} {
		var id string
		err := tx.QueryRow(ctx, `
insert into linear_job.jobtrace_companies
  (name, slug, ats_provider, board_token, poll_enabled, auto_created, discovered_from)
values ($1, $2, $3, $4, true, false, $5)
on conflict (slug) do nothing
returning id::text`, board.name, slug, board.ref.Provider, board.ref.Token, source).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return "", err
		}
		if err := tx.Commit(ctx); err != nil {
			return "", err
		}
		return id, nil
	}
	return "", nil
}

// lastDisabledATS is the most recent switch set DisabledATSProviders read. A
// failed read used to answer "none disabled", so a database blip polled every
// provider an operator had switched off.
var lastDisabledATS struct {
	sync.Mutex
	set map[string]bool
}

// DisabledATSProviders lists the ATS providers an operator switched off in
// jobtrace_source_config; the board loops skip their companies. When the read
// fails it answers the last set it read, and none only if it never read one.
func DisabledATSProviders(ctx context.Context, db *database.DB) map[string]bool {
	if db == nil {
		return map[string]bool{}
	}
	disabled, err := loadDisabledATSProviders(ctx, db)
	return rememberDisabledATS(disabled, err)
}

func loadDisabledATSProviders(ctx context.Context, db *database.DB) (map[string]bool, error) {
	rows, err := db.Pool().Query(ctx, `
select source from linear_job.jobtrace_source_config
where kind = 'ats' and not enabled`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	disabled := map[string]bool{}
	for rows.Next() {
		var source string
		if err := rows.Scan(&source); err != nil {
			return nil, err
		}
		disabled[source] = true
	}
	return disabled, rows.Err()
}

func rememberDisabledATS(disabled map[string]bool, err error) map[string]bool {
	lastDisabledATS.Lock()
	defer lastDisabledATS.Unlock()
	if err == nil {
		lastDisabledATS.set = disabled
		return maps.Clone(disabled)
	}
	if lastDisabledATS.set == nil {
		slog.Warn("jobs: could not load ATS provider switches; none were read yet, so every provider polls", "error", err)
		return map[string]bool{}
	}
	slog.Warn("jobs: could not load ATS provider switches; using the last switches read", "error", err)
	return maps.Clone(lastDisabledATS.set)
}
