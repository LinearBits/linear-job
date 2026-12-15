package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"log/slog"
	"net/url"
	"strings"
	"time"
)

type applicationDiscovery struct {
	ID, Name, Website, BoardID, Token string
	Attempts                          int
	Manual                            bool
}

func runApplicationDiscovery(ctx context.Context, db *database.DB) {
	allowAutomatic := RefreshSettings(ctx, db).AutoDiscoverBoards
	withAdvisoryLock(ctx, db, 0x4a6f62446973636f, func() {
		checkedWork := false
		for i := 0; i < 10 && ctx.Err() == nil; i++ {
			d, err := claimApplicationDiscovery(ctx, db, allowAutomatic)
			if errors.Is(err, pgx.ErrNoRows) {
				break
			}
			if err != nil {
				slog.Warn("jobs: company discovery claim failed", "error", err)
				break
			}
			checkedWork = true
			taskCtx, cancel := context.WithTimeout(ctx, 75*time.Second)
			board, state, detail, err := discoverApplicationCompany(taskCtx, db, d)
			cancel()
			delay := 7 * 24 * time.Hour
			if err != nil {
				state, detail = "retry", truncateErr(err.Error(), 500)
				delay = discoveryRetryDelay(d.Attempts)
			}
			var unsupported *UnsupportedCareerPlatformError
			if errors.As(err, &unsupported) {
				state, detail = "unsupported", unsupported.Error()
				delay = 30 * 24 * time.Hour
			}
			if state == "needs_website" {
				delay = 30 * 24 * time.Hour
			}
			_, err = db.Pool().Exec(ctx, `update linear_job.jobtrace_company_discovery
set state=$3,board_id=nullif($4,'')::uuid,last_error=$5,last_checked_at=now(),
next_attempt_at=now()+make_interval(secs=>$6),attempts=case when $3='watching' then 0 else attempts end,
manual_requested=manual_requested and $3='retry',lease_until=null,claim_token=null,updated_at=now()
where id=$1::uuid and claim_token=$2::uuid`, d.ID, d.Token, state, board, detail, delay.Seconds())
			if err != nil {
				slog.Warn("jobs: company discovery result failed", "error", err)
			}
			if !sleepOrDone(ctx, 500*time.Millisecond) {
				return
			}
		}
		if allowAutomatic || checkedWork {
			if err := reconcileDiscoveredApplications(ctx, db); err != nil {
				slog.Warn("jobs: discovered application linking failed", "error", err)
			}
		}
	})
}
func discoveryRetryDelay(attempts int) time.Duration {
	switch {
	case attempts <= 1:
		return time.Hour
	case attempts == 2:
		return 6 * time.Hour
	case attempts == 3:
		return 24 * time.Hour
	default:
		return 7 * 24 * time.Hour
	}
}
func claimApplicationDiscovery(ctx context.Context, db *database.DB, allowAutomatic bool) (applicationDiscovery, error) {
	var d applicationDiscovery
	err := db.Pool().QueryRow(ctx, `with candidate as (
select id from linear_job.jobtrace_company_discovery d
where state<>'paused' and next_attempt_at<=now() and (lease_until is null or lease_until<now())
and (d.manual_requested or ($1 and (
  exists(select 1 from linear_job.jobtrace_application_discovery a where a.discovery_id=d.id)
  or exists(select 1 from linear_job.jobtrace_discovery_observations o where o.discovery_id=d.id and o.last_seen_at>now()-interval '30 days')
)))
order by d.manual_requested desc,next_attempt_at,created_at for update skip locked limit 1
) update linear_job.jobtrace_company_discovery d
set state='running',attempts=attempts+1,lease_until=now()+interval '2 minutes',claim_token=gen_random_uuid()
from candidate c where d.id=c.id
returning d.id::text,d.company_name,d.website_url,coalesce(d.board_id::text,''),d.claim_token::text,d.attempts,d.manual_requested`,
		allowAutomatic).Scan(&d.ID, &d.Name, &d.Website, &d.BoardID, &d.Token, &d.Attempts, &d.Manual)
	return d, err
}
func discoverApplicationCompany(ctx context.Context, db *database.DB, d applicationDiscovery) (string, string, string, error) {
	rows, err := db.Pool().Query(ctx, `select distinct b.id::text,b.ats_provider,b.board_token,b.poll_enabled,coalesce(b.canonical_company_id::text,b.id::text),
  b.last_polled_at is not null and coalesce(b.last_poll_status,'ok')='ok'
from linear_job.jobtrace_companies b left join linear_job.companies c on c.id=b.canonical_company_id
where not b.auto_created and b.ats_provider not in ('manual','extension')
and (b.id=nullif($1,'')::uuid or ($1='' and $4='' and (lower(trim(b.name))=lower(trim($2)) or c.normalized_name=$3)))
limit 100`, d.BoardID, d.Name, CompanyNormalizedKey(d.Name), d.Website)
	if err != nil {
		return "", "", "", err
	}
	type board struct {
		id, provider, token, employer string
		enabled, healthy              bool
	}
	var boards []board
	for rows.Next() {
		var b board
		if err := rows.Scan(&b.id, &b.provider, &b.token, &b.enabled, &b.employer, &b.healthy); err != nil {
			rows.Close()
			return "", "", "", err
		}
		boards = append(boards, b)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return "", "", "", err
	}
	disabled := DisabledATSProviders(ctx, db)
	if len(boards) > 0 {
		if d.BoardID == "" && d.Website == "" {
			if len(boards) == 100 {
				return "", "needs_website", "Company name is too broad; verify its careers URL", nil
			}
			for _, b := range boards[1:] {
				if b.employer != boards[0].employer {
					return "", "needs_website", "Multiple employers share this name; verify the company careers URL", nil
				}
			}
		}
		for _, b := range boards {
			if b.enabled && !disabled[b.provider] {
				if d.Manual || !b.healthy {
					if err := pollDiscoveredBoard(ctx, db, b.id, b.provider, b.token); err != nil {
						return b.id, "", "", err
					}
				}
				return b.id, "watching", "Using existing company board", nil
			}
		}
		return boards[0].id, "paused", "Company or provider polling is disabled; operator action required", nil
	}
	verifiedWebsite := discoveryCandidate(d.Website)
	candidates, err := applicationCareerCandidates(ctx, db, d)
	if err != nil {
		return "", "", "", err
	}
	if len(candidates) == 0 {
		site, err := discoverOfficialWebsite(ctx, d.Name)
		if err != nil {
			return "", "", "", err
		}
		if site != "" {
			candidates = append(candidates, site)
			verifiedWebsite = site
		}
	}
	if len(candidates) == 0 {
		return "", "needs_website", "No unambiguous company website found; supply its careers URL", nil
	}
	var lastErr error
	for _, candidate := range candidates {
		result, err := DiscoverCompanyCareerSource(ctx, candidate)
		if err != nil {
			lastErr = err
			continue
		}
		if !companyNamesMatch(result.CompanyName, d.Name) && candidate != verifiedWebsite {
			lastErr = fmt.Errorf("career source identifies %q, not %q; verify the company website", result.CompanyName, d.Name)
			continue
		}
		if disabled[result.Provider] {
			return "", "paused", "Discovered provider is disabled", nil
		}
		employerDomain := ""
		if _, directATS := ParseATSBoardURL(candidate); !directATS {
			u, parseErr := url.Parse(candidate)
			if parseErr != nil {
				return "", "", "", parseErr
			}
			employerDomain = registrableDomain(strings.ToLower(u.Hostname()))
			if domainOwnedByOtherName(ctx, db, employerDomain, d.Name) {
				return "", "needs_website", "Website belongs to a different registered employer; verify the company", nil
			}
		}
		ref := ATSBoardRef{Provider: result.Provider, Token: result.BoardToken, NameHint: d.Name}
		id, err := registerDiscoveredBoard(ctx, db, "application", discoveredBoard{ref: ref, name: d.Name})
		if err != nil {
			return "", "", "", err
		}
		if id == "" {
			err = db.Pool().QueryRow(ctx, `select id::text from linear_job.jobtrace_companies where ats_provider=$1 and lower(board_token)=lower($2) limit 1`, ref.Provider, ref.Token).Scan(&id)
			if err != nil {
				return "", "", "", err
			}
		}
		var enabled bool
		if err = db.Pool().QueryRow(ctx, `select poll_enabled from linear_job.jobtrace_companies where id=$1::uuid`, id).Scan(&enabled); err != nil {
			return "", "", "", err
		}
		if !enabled {
			return id, "paused", "Existing company board is paused", nil
		}
		if employerDomain != "" {
			if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_companies
set careers_url=case when careers_url='' then $2 else careers_url end,
 domain=case when domain='' then $3 else domain end where id=$1::uuid`, id, result.CareersURL, employerDomain); err != nil {
				return id, "", "", err
			}
			if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_company_discovery
set website_url=case when website_url='' then $3 else website_url end
where id=$1::uuid and claim_token=$2::uuid`, d.ID, d.Token, candidate); err != nil {
				return id, "", "", err
			}
		}
		ResolveBoardBestEffort(ctx, db, id)
		if err := pollDiscoveredBoard(ctx, db, id, ref.Provider, ref.Token); err != nil {
			return id, "", "", err
		}
		return id, "watching", result.Summary, nil
	}
	if lastErr == nil {
		lastErr = fmt.Errorf("no verified public career source found")
	}
	return "", "", "", lastErr
}

func pollDiscoveredBoard(ctx context.Context, db *database.DB, id, provider, token string) error {
	var pollErr error
	if !withCompanyPollLock(ctx, db, id, func() { pollErr = ProcessCompany(ctx, db, id, provider, token) }) {
		return errors.New("company board is currently being polled or could not be locked")
	}
	return pollErr
}

var discoveryFeedHosts = map[string]bool{"devitjobs.com": true, "devitjobs.uk": true, "themuse.com": true, "builtin.com": true, "dice.com": true, "jsearch.io": true, "4dayweek.io": true}

func discoveryCandidate(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil {
		return ""
	}
	if _, ok := ParseATSBoardURL(u.String()); !ok {
		host := strings.ToLower(u.Hostname())
		if logoDomainDenylist[host] || logoDomainDenylist[registrableDomain(host)] || discoveryFeedHosts[registrableDomain(host)] {
			return ""
		}
	}
	u.Fragment = ""
	return u.String()
}

// A generic job-detail page is evidence for its employer's site, not a
// complete company listing. Known ATS URLs already identify the whole board.
func companyDiscoverySeed(raw string) string {
	candidate := discoveryCandidate(raw)
	if candidate == "" {
		return ""
	}
	if _, ok := ParseATSBoardURL(candidate); ok {
		return candidate
	}
	u, err := url.Parse(candidate)
	if err != nil {
		return ""
	}
	u.Path, u.RawPath, u.RawQuery, u.Fragment = "/", "", "", ""
	return u.String()
}

func applicationCareerCandidates(ctx context.Context, db *database.DB, d applicationDiscovery) ([]string, error) {
	var out []string
	seen := map[string]bool{}
	add := func(raw string) {
		if value := discoveryCandidate(raw); value != "" && !seen[value] && len(out) < 3 {
			seen[value] = true
			out = append(out, value)
		}
	}
	add(d.Website)
	rows, err := db.Pool().Query(ctx, `select coalesce(c.careers_url,''),coalesce(c.website_url,''),coalesce(b.domain,''),
coalesce(a.detection_payload->'insights'->>'companyDomain',''),coalesce(a.capture_payload->>'companyWebsite',''),
coalesce(a.capture_payload->>'applyUrl',''),a.source_url,a.canonical_url
from linear_job.jobtrace_application_discovery link
join linear_job.jobtrace_applications a on a.id=link.application_id
left join linear_job.jobtrace_jobs j on j.id=a.job_id
left join linear_job.jobtrace_companies b on b.id=j.company_id
left join linear_job.companies c on c.id=b.canonical_company_id
where link.discovery_id=$1::uuid order by a.created_at limit 20`, d.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var careers, website, domain, hint, supplied, apply, source, canonical string
		if err := rows.Scan(&careers, &website, &domain, &hint, &supplied, &apply, &source, &canonical); err != nil {
			return nil, err
		}
		for _, s := range []string{careers, website, domain, supplied, hint} {
			add(s)
		}
		for _, s := range []string{apply, source, canonical} {
			add(companyDiscoverySeed(s))
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if len(out) == 3 {
		return out, nil
	}
	samples, err := db.Pool().Query(ctx, `select sample_url from linear_job.jobtrace_discovery_observations
where discovery_id = $1::uuid and last_seen_at > now() - interval '30 days' and sample_url <> ''
order by last_seen_at desc, source limit 10`, d.ID)
	if err != nil {
		return nil, err
	}
	defer samples.Close()
	for samples.Next() && len(out) < 3 {
		var sample string
		if err := samples.Scan(&sample); err != nil {
			return nil, err
		}
		add(sample)
	}
	return out, samples.Err()
}

// A name-only lookup must identify one exact company, not the first search hit.
func discoverOfficialWebsite(ctx context.Context, name string) (string, error) {
	q := url.Values{"action": {"wbsearchentities"}, "search": {name}, "language": {"en"}, "type": {"item"}, "limit": {"5"}, "format": {"json"}}
	var results struct {
		Search []struct{ ID, Label, Description string } `json:"search"`
	}
	if err := fetchJSONLimit(ctx, "https://www.wikidata.org/w/api.php?"+q.Encode(), &results, 1<<20); err != nil {
		return "", err
	}
	var id string
	for _, hit := range results.Search {
		desc := strings.ToLower(hit.Description)
		if !companyNamesMatch(name, hit.Label) || !(strings.Contains(desc, "company") || strings.Contains(desc, "corporation") || strings.Contains(desc, "business")) {
			continue
		}
		if id != "" {
			return "", nil
		}
		id = hit.ID
	}
	if id == "" {
		return "", nil
	}
	var raw json.RawMessage
	if err := fetchJSONLimit(ctx, "https://www.wikidata.org/wiki/Special:EntityData/"+url.PathEscape(id)+".json", &raw, 1<<20); err != nil {
		return "", err
	}
	return discoveryCandidate(parseWikidataEntity(raw, id, "", "").Website), nil
}
func reconcileDiscoveredApplications(ctx context.Context, db *database.DB) error {
	_, err := db.Pool().Exec(ctx, `with candidates as (
select a.id as application_id,a.profile_id,min(winner.id::text)::uuid as job_id
from linear_job.jobtrace_application_discovery link
join linear_job.jobtrace_company_discovery d on d.id=link.discovery_id and d.board_id is not null
join linear_job.jobtrace_applications a on a.id=link.application_id
left join linear_job.jobtrace_jobs old on old.id=a.job_id
join linear_job.jobtrace_jobs j on j.company_id=d.board_id and j.owner_profile_id is null and not j.hidden
join linear_job.jobtrace_jobs winner on winner.id=coalesce(j.canonical_job_id,j.id) and winner.owner_profile_id is null and not winner.hidden
where (old.id is null or old.owner_profile_id=a.profile_id or old.company_id<>d.board_id)
and ((j.apply_url<>'' and j.apply_url in (a.canonical_url,a.source_url,a.capture_payload->>'applyUrl'))
or (j.canonical_apply_url<>'' and j.canonical_apply_url in (a.canonical_url,a.source_url,old.canonical_apply_url))
or (old.dedupe_fingerprint<>'' and old.dedupe_fingerprint=j.dedupe_fingerprint))
group by a.id having count(distinct winner.id)=1
),ranked as (
select c.*,row_number() over(partition by profile_id,job_id order by application_id) as rank from candidates c
),linked as (
update linear_job.jobtrace_applications a set job_id=c.job_id from ranked c
where a.id=c.application_id and a.job_id is distinct from c.job_id and c.rank=1 and not exists(
 select 1 from linear_job.jobtrace_applications other where other.profile_id=c.profile_id and other.job_id=c.job_id and other.id<>a.id
) returning a.id,a.job_id
)
update linear_job.jobtrace_application_discovery d set matched_job_id=l.job_id,matched_at=now()
from linked l where d.application_id=l.id`)
	return err
}
