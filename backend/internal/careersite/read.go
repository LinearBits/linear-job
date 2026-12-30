package careersite

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/egress"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

const (
	// maxBoardBytes bounds one answer. Ashby and Lever send every description
	// with the list, so a large employer's board runs to several megabytes.
	maxBoardBytes  = 48 << 20
	requestTimeout = 12 * time.Second
	userAgent      = "Mozilla/5.0 (compatible; JobBoardReader/1.0)"
)

var (
	errNoListing  = errors.New("board answer has no job list")
	errUnreadable = errors.New("none of the board's roles could be read")
)

type boardReader func(ctx context.Context, f fetcher, token string) (Board, error)

// boardReaders are the platforms that publish an employer's open roles without
// a key. SmartRecruiters is left out on purpose: its robots.txt refuses
// automated readers.
var boardReaders map[string]boardReader

func init() {
	boardReaders = map[string]boardReader{
		"ashby":      readAshby,
		"greenhouse": readGreenhouse,
		"lever":      readLever,
		"rippling":   readRippling,
		"workable":   readWorkable,
		"workday":    readWorkday,
	}
}

// Reader reads public job boards, one request at a time to each platform.
type Reader struct {
	client *http.Client
	lanes  map[string]*lane
	now    func() time.Time
}

// fetcher makes one board's requests.
type fetcher struct {
	client *http.Client
	lane   *lane
	now    time.Time
}

// NewReader returns a Reader; a nil transport means the default one. Redirects
// are refused, so a read never leaves the platforms named in this package.
func NewReader(transport http.RoundTripper) *Reader {
	r := &Reader{
		client: egress.NewClient(egress.Options{
			Name:       "careersite",
			Timeout:    requestTimeout,
			NoRedirect: true,
			Transport:  transport,
		}),
		lanes: make(map[string]*lane, len(boardReaders)),
		now:   time.Now,
	}
	for provider := range boardReaders {
		r.lanes[provider] = &lane{gap: platformGaps[provider]}
	}
	return r
}

// Read counts the roles open on one employer's board.
func (r *Reader) Read(ctx context.Context, c Company) (Board, error) {
	if !c.Readable() {
		return Board{}, fmt.Errorf("%s: no public board to read", c.Slug)
	}
	board, err := boardReaders[c.Provider](ctx, fetcher{client: r.client, lane: r.lanes[c.Provider], now: r.now()}, c.Token)
	if err != nil {
		return Board{}, fmt.Errorf("%s: %w", c.Slug, err)
	}
	return board, nil
}

func (f fetcher) fetch(ctx context.Context, method, endpoint string, body io.Reader, visit func(io.Reader) error) error {
	if err := f.lane.wait(ctx); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", userAgent)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := f.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusTooManyRequests || res.StatusCode == http.StatusServiceUnavailable {
		f.lane.pause(res.Header)
		return ErrBusy
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("board answered %d", res.StatusCode)
	}
	return visit(io.LimitReader(res.Body, maxBoardBytes))
}

// readList reads a board that answers with every role at once.
func readList[T any](ctx context.Context, f fetcher, endpoint, field string, convert func(T) (listing, bool)) (Board, error) {
	var found []listing
	skipped := 0
	err := f.fetch(ctx, http.MethodGet, endpoint, nil, func(body io.Reader) (err error) {
		skipped, err = eachItem(body, field, func(item T) {
			if l, ok := convert(item); ok {
				found = append(found, l)
			}
		})
		return err
	})
	if err != nil {
		return Board{}, err
	}
	return readBoard(found, skipped, f.now)
}

// readBoard refuses a board whose roles were all unreadable: it would look like
// an employer with nothing open.
func readBoard(found []listing, skipped int, now time.Time) (Board, error) {
	board := summarize(found, now)
	board.Partial = board.Partial || skipped > 0
	if board.Partial && len(board.Openings) == 0 {
		return Board{}, errUnreadable
	}
	return board, nil
}

// eachItem decodes the array called field (or, for "", the document itself) one
// element at a time, so the descriptions some boards attach are never held. It
// returns how many elements had an unexpected shape.
func eachItem[T any](body io.Reader, field string, visit func(T)) (skipped int, err error) {
	dec := json.NewDecoder(body)
	if field != "" {
		if err := expectDelim(dec, '{'); err != nil {
			return 0, err
		}
		for {
			if !dec.More() {
				return 0, errNoListing
			}
			key, err := dec.Token()
			if err != nil {
				return 0, err
			}
			if key == field {
				break
			}
			var other json.RawMessage
			if err := dec.Decode(&other); err != nil {
				return 0, err
			}
		}
	}
	if err := expectDelim(dec, '['); err != nil {
		return 0, err
	}
	for dec.More() {
		var item T
		if err := dec.Decode(&item); err != nil {
			// One role with an unexpected field type must not hide the rest;
			// the decoder has already read past it.
			if errors.As(err, new(*json.UnmarshalTypeError)) {
				skipped++
				continue
			}
			return skipped, err
		}
		visit(item)
	}
	return skipped, expectDelim(dec, ']')
}

func expectDelim(dec *json.Decoder, want json.Delim) error {
	got, err := dec.Token()
	if err != nil {
		return err
	}
	if got != want {
		return errNoListing
	}
	return nil
}

func parseTime(value string) time.Time {
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04:05", time.DateOnly} {
		if t, err := time.Parse(layout, value); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}

func readGreenhouse(ctx context.Context, f fetcher, token string) (Board, error) {
	type job struct {
		Title    string `json:"title"`
		URL      string `json:"absolute_url"`
		Location struct {
			Name string `json:"name"`
		} `json:"location"`
		FirstPublished string `json:"first_published"`
	}
	endpoint := "https://boards-api.greenhouse.io/v1/boards/" + url.PathEscape(token) + "/jobs"
	return readList(ctx, f, endpoint, "jobs", func(j job) (listing, bool) {
		return listing{Opening: Opening{
			Title: j.Title, URL: secureURL(j.URL), Location: j.Location.Name,
			Remote: jobparse.InferRemote(j.Location.Name), PostedAt: parseTime(j.FirstPublished),
		}}, true
	})
}

// secureURL upgrades the plain http links some older boards still list.
func secureURL(raw string) string {
	if rest, ok := strings.CutPrefix(raw, "http://"); ok {
		return "https://" + rest
	}
	return raw
}

func readAshby(ctx context.Context, f fetcher, token string) (Board, error) {
	type job struct {
		Title         string `json:"title"`
		URL           string `json:"jobUrl"`
		Location      string `json:"location"`
		Department    string `json:"department"`
		PublishedAt   string `json:"publishedAt"`
		IsRemote      bool   `json:"isRemote"`
		IsListed      *bool  `json:"isListed"`
		WorkplaceType string `json:"workplaceType"`
	}
	endpoint := "https://api.ashbyhq.com/posting-api/job-board/" + url.PathEscape(token)
	return readList(ctx, f, endpoint, "jobs", func(j job) (listing, bool) {
		remote := strings.EqualFold(j.WorkplaceType, "Remote") || (j.WorkplaceType == "" && j.IsRemote)
		return listing{department: j.Department, Opening: Opening{
			Title: j.Title, URL: j.URL, Location: j.Location, Remote: remote, PostedAt: parseTime(j.PublishedAt),
		}}, j.IsListed == nil || *j.IsListed
	})
}

func readLever(ctx context.Context, f fetcher, token string) (Board, error) {
	type job struct {
		Title      string `json:"text"`
		URL        string `json:"hostedUrl"`
		CreatedAt  int64  `json:"createdAt"`
		Workplace  string `json:"workplaceType"`
		Categories struct {
			Location   string `json:"location"`
			Department string `json:"department"`
			Team       string `json:"team"`
		} `json:"categories"`
	}
	endpoint := "https://api.lever.co/v0/postings/" + url.PathEscape(token) + "?mode=json"
	return readList(ctx, f, endpoint, "", func(j job) (listing, bool) {
		department := j.Categories.Department
		if department == "" {
			department = j.Categories.Team
		}
		opening := Opening{
			Title: j.Title, URL: j.URL, Location: j.Categories.Location,
			Remote: strings.EqualFold(j.Workplace, "remote") || jobparse.InferRemote(j.Categories.Location),
		}
		if j.CreatedAt > 0 {
			opening.PostedAt = time.UnixMilli(j.CreatedAt).UTC()
		}
		return listing{department: department, Opening: opening}, true
	})
}

func readWorkable(ctx context.Context, f fetcher, token string) (Board, error) {
	type job struct {
		Title       string `json:"title"`
		URL         string `json:"url"`
		Department  string `json:"department"`
		City        string `json:"city"`
		Country     string `json:"country"`
		Remote      bool   `json:"telecommuting"`
		PublishedOn string `json:"published_on"`
	}
	endpoint := "https://apply.workable.com/api/v1/widget/accounts/" + url.PathEscape(token)
	return readList(ctx, f, endpoint, "jobs", func(j job) (listing, bool) {
		return listing{department: j.Department, Opening: Opening{
			Title: j.Title, URL: j.URL, Location: joinPlace(j.City, j.Country),
			Remote: j.Remote, PostedAt: parseTime(j.PublishedOn),
		}}, true
	})
}

func joinPlace(parts ...string) string {
	var kept []string
	for _, part := range parts {
		if part = strings.TrimSpace(part); part != "" {
			kept = append(kept, part)
		}
	}
	return strings.Join(kept, ", ")
}

func readRippling(ctx context.Context, f fetcher, token string) (Board, error) {
	type job struct {
		Title      string `json:"name"`
		URL        string `json:"url"`
		Department struct {
			Label string `json:"label"`
		} `json:"department"`
		Location struct {
			Label string `json:"label"`
		} `json:"workLocation"`
	}
	endpoint := "https://api.rippling.com/platform/api/ats/v1/board/" + url.PathEscape(token) + "/jobs"
	return readList(ctx, f, endpoint, "", func(j job) (listing, bool) {
		return listing{department: j.Department.Label, Opening: Opening{
			Title: j.Title, URL: j.URL, Location: j.Location.Label, Remote: jobparse.InferRemote(j.Location.Label),
		}}, true
	})
}
