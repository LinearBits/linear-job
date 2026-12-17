package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-bits/shared/safe"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	geocodeBackfillBatch = 400
	geocodeHTTPTimeout   = 12 * time.Second
	// Open-Meteo asks for polite use; keep a process-wide floor between calls.
	geocodeMinInterval = 200 * time.Millisecond
	// geocodeConcurrency bounds scheduled per-job geocodes so an ingest burst
	// can't park one live goroutine per upserted job.
	geocodeConcurrency = 4
	// geocodeRateLimitPause is how long a 429 without a usable Retry-After
	// stops every upstream call.
	geocodeRateLimitPause    = 10 * time.Minute
	geocodeRateLimitPauseMax = time.Hour
)

// errGeocodeRateLimited is Open-Meteo refusing for volume. It says nothing
// about the location, so the job keeps an empty geocode_status and a later
// pass retries it.
var errGeocodeRateLimited = errors.New("open-meteo geocode rate limited")

// errGeocoderDisabled is JOBS_GEOCODER=off; like a rate limit it leaves the
// job's geocode_status empty.
var errGeocoderDisabled = errors.New("geocoder disabled")

var (
	geocodeHTTPMu      sync.RWMutex
	geocodeHTTPClient  = &http.Client{Timeout: geocodeHTTPTimeout}
	geocodeMu          sync.Mutex
	geocodeLastCall    time.Time
	geocodePausedUntil time.Time
	geocodeSem         = make(chan struct{}, geocodeConcurrency)
	geocodeWG          sync.WaitGroup
	remoteLocationRE   = regexp.MustCompile(`(?i)^\s*remote(\s|$|[—\-–,:(])`)
)

func getGeocodeHTTPClient() *http.Client {
	geocodeHTTPMu.RLock()
	defer geocodeHTTPMu.RUnlock()
	return geocodeHTTPClient
}

func swapGeocodeHTTPClient(next *http.Client) *http.Client {
	geocodeHTTPMu.Lock()
	defer geocodeHTTPMu.Unlock()
	prev := geocodeHTTPClient
	geocodeHTTPClient = next
	return prev
}

func waitScheduledGeocodes() {
	geocodeWG.Wait()
}

type openMeteoSearchResponse struct {
	Results []struct {
		Latitude    float64 `json:"latitude"`
		Longitude   float64 `json:"longitude"`
		Name        string  `json:"name"`
		FeatureCode string  `json:"feature_code"`
		CountryCode string  `json:"country_code"`
		Admin1      string  `json:"admin1"`
	} `json:"results"`
}

type geocodeCacheEntry struct {
	lat, lng float64
	ok       bool
}

// geocodeCache remembers resolved places for the process: a feed writes the
// same few hundred locations across thousands of roles.
var (
	geocodeCacheMu sync.Mutex
	geocodeCache   = map[string]geocodeCacheEntry{}
)

const (
	geocodeCacheMax = 20000
	// geocodeMaxCities bounds lookups for a multi-city posting whose first
	// cities the geocoder cannot place.
	geocodeMaxCities = 3
)

func shouldSkipGeocode(location string, _ bool) bool {
	_, hasCity := parseGeoTarget(location)
	return !hasCity
}

func geocodeQuery(location string) string {
	loc := strings.TrimSpace(location)
	loc = remoteLocationRE.ReplaceAllString(loc, "")
	loc = strings.Trim(loc, " ,;—–-")
	if loc == "" {
		return strings.TrimSpace(location)
	}
	return loc
}

// throttleGeocode reserves the next upstream call slot under the lock and
// sleeps outside it, returning early if ctx is cancelled or a 429 paused calls.
func throttleGeocode(ctx context.Context) error {
	geocodeMu.Lock()
	now := time.Now()
	if now.Before(geocodePausedUntil) {
		geocodeMu.Unlock()
		return errGeocodeRateLimited
	}
	next := geocodeLastCall.Add(geocodeMinInterval)
	if next.Before(now) {
		next = now
	}
	geocodeLastCall = next
	geocodeMu.Unlock()
	delay := time.Until(next)
	if delay <= 0 {
		return nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// forwardGeocode places a posting at the city its location names. ok=false
// (no error) means the location names no single city — country/state/region
// only, or no populated place matches the named state and country.
func forwardGeocode(ctx context.Context, location string) (lat, lng float64, ok bool, err error) {
	for _, target := range parseGeoTargets(location, geocodeMaxCities) {
		lat, lng, ok, err = geocodeTarget(ctx, target)
		if err != nil || ok {
			return lat, lng, ok, err
		}
	}
	return 0, 0, false, nil
}

func geocodeTarget(ctx context.Context, target geoTarget) (lat, lng float64, ok bool, err error) {
	key := target.key()
	geocodeCacheMu.Lock()
	hit, cached := geocodeCache[key]
	geocodeCacheMu.Unlock()
	if cached {
		return hit.lat, hit.lng, hit.ok, nil
	}
	var best geoCandidate
	found := false
	for _, search := range target.searches() {
		candidates, err := searchOpenMeteo(ctx, search)
		if err != nil {
			return 0, 0, false, err
		}
		if best, found = pickGeoCandidate(search, candidates); found {
			break
		}
	}
	entry := geocodeCacheEntry{lat: best.Latitude, lng: best.Longitude, ok: found}
	geocodeCacheMu.Lock()
	if len(geocodeCache) >= geocodeCacheMax {
		geocodeCache = map[string]geocodeCacheEntry{}
	}
	geocodeCache[key] = entry
	geocodeCacheMu.Unlock()
	return entry.lat, entry.lng, entry.ok, nil
}

func searchOpenMeteo(ctx context.Context, target geoTarget) ([]geoCandidate, error) {
	if err := throttleGeocode(ctx); err != nil {
		return nil, err
	}
	cfg := Geocoder()
	if cfg.Disabled {
		return nil, errGeocoderDisabled
	}
	params := url.Values{}
	params.Set("name", target.City)
	// A common town name ("Franklin") has dozens of US hits; the named state's
	// may be far down the list.
	count := "10"
	if target.Admin1 != "" {
		count = "100"
	}
	params.Set("count", count)
	params.Set("language", "en")
	params.Set("format", "json")
	if target.CountryCode != "" {
		params.Set("countryCode", target.CountryCode)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.RequestURL(params), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "LinearPad-JobGeocode/1.0 (+https://linearbits.com)")

	res, err := getGeocodeHTTPClient().Do(req)
	if err != nil {
		return nil, RedactURLError(err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusTooManyRequests {
		pauseGeocode(res.Header.Get("Retry-After"), time.Now())
		return nil, errGeocodeRateLimited
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("open-meteo geocode HTTP %d", res.StatusCode)
	}
	var body openMeteoSearchResponse
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return nil, err
	}
	out := make([]geoCandidate, 0, len(body.Results))
	for _, r := range body.Results {
		out = append(out, geoCandidate{
			Latitude: r.Latitude, Longitude: r.Longitude,
			FeatureCode: r.FeatureCode, CountryCode: r.CountryCode, Admin1: r.Admin1,
		})
	}
	return out, nil
}

// pauseGeocode stops upstream calls for the Retry-After seconds, or
// geocodeRateLimitPause without one, capped at geocodeRateLimitPauseMax.
func pauseGeocode(retryAfter string, now time.Time) {
	pause := geocodeRateLimitPause
	if secs, err := strconv.Atoi(strings.TrimSpace(retryAfter)); err == nil && secs > 0 {
		pause = min(time.Duration(secs)*time.Second, geocodeRateLimitPauseMax)
	}
	geocodeMu.Lock()
	if until := now.Add(pause); until.After(geocodePausedUntil) {
		geocodePausedUntil = until
	}
	geocodeMu.Unlock()
}

func writeGeocode(ctx context.Context, db *database.DB, jobID string, lat, lng *float64, status string) error {
	uid, err := database.ParseUUID(jobID)
	if err != nil {
		return err
	}
	params := postgres.SetJobtraceJobGeocodeParams{
		Column1:       uid,
		GeocodeStatus: status,
	}
	if lat != nil && lng != nil {
		params.Latitude = pgtype.Float8{Float64: *lat, Valid: true}
		params.Longitude = pgtype.Float8{Float64: *lng, Valid: true}
	}
	// The status write gets its own short deadline detached from the work
	// context: a geocode that died on its deadline must still record "failed",
	// or the row keeps its empty status and is rescheduled on every poll.
	wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return db.Q.SetJobtraceJobGeocode(wctx, params)
}

func geocodeOneJob(ctx context.Context, db *database.DB, jobID, location string, remote bool) error {
	if shouldSkipGeocode(location, remote) {
		return writeGeocode(ctx, db, jobID, nil, nil, "skipped")
	}
	lat, lng, ok, err := forwardGeocode(ctx, location)
	if err != nil {
		// A rate limit or shutdown is no verdict on the location: leave the
		// status empty so the backfill retries it.
		if errors.Is(err, errGeocodeRateLimited) || errors.Is(err, context.Canceled) {
			return err
		}
		slog.Debug("jobs: geocode request failed", "job", jobID, "error", err)
		return writeGeocode(ctx, db, jobID, nil, nil, "failed")
	}
	if !ok {
		// Country-, state- or region-only locations have no honest pin.
		if _, parsed := parseGeoTarget(location); !parsed {
			return writeGeocode(ctx, db, jobID, nil, nil, "skipped")
		}
		return writeGeocode(ctx, db, jobID, nil, nil, "failed")
	}
	return writeGeocode(ctx, db, jobID, &lat, &lng, "ok")
}

func scheduleGeocode(ctx context.Context, db *database.DB, jobID, location string, remote bool, geocodeStatus string) {
	if db == nil || jobID == "" || geocodeStatus != "" || Geocoder().Disabled {
		return
	}
	jid, loc := jobID, location
	rem := remote
	parent := context.WithoutCancel(ctx)
	// Take the slot before starting the goroutine. Acquiring it inside parked
	// one goroutine per upserted job behind the four slots (thousands after a
	// big board), none of them stoppable at shutdown. A job that finds every
	// slot busy keeps geocode_status '' and BackfillJobGeocode picks it up.
	select {
	case geocodeSem <- struct{}{}:
	default:
		return
	}
	geocodeWG.Add(1)
	safe.Go(parent, "ingest.geocode_job", func(ctx context.Context) {
		defer func() {
			<-geocodeSem
			geocodeWG.Done()
		}()
		gctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		if err := geocodeOneJob(gctx, db, jid, loc, rem); err != nil {
			slog.Debug("jobs: geocode write failed", "job", jid, "error", err)
		}
	})
}

// BackfillJobGeocode resolves coordinates for active jobs still pending geocode.
func BackfillJobGeocode(ctx context.Context, db *database.DB) (updated int, err error) {
	if db == nil || Geocoder().Disabled {
		return 0, nil
	}
	rows, err := db.Q.ListJobtraceJobsNeedingGeocode(ctx, geocodeBackfillBatch)
	if err != nil {
		return 0, err
	}
	for _, row := range rows {
		if err := geocodeOneJob(ctx, db, row.ID, row.Location, row.Remote); err != nil {
			if errors.Is(err, errGeocodeRateLimited) || errors.Is(err, context.Canceled) || ctx.Err() != nil {
				return updated, err
			}
			slog.Warn("jobs: geocode backfill failed", "job", row.ID, "error", err)
			continue
		}
		updated++
	}
	return updated, nil
}
