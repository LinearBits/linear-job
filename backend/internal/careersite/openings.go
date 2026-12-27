package careersite

import (
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/LinearBits/linear-job/internal/jobparse"
	"github.com/LinearBits/linear-job/internal/roles"
)

const (
	// MaxOpenings bounds the titles kept for one employer, newest first.
	MaxOpenings = 300
	maxTitle    = 200
	maxLocation = 160
	maxURL      = 1000
	maxMix      = 6
	newRoleAge  = 7 * 24 * time.Hour
)

// Opening is one open role: its title and where to read it on the employer's
// own site.
type Opening struct {
	Title    string
	Location string
	URL      string
	Remote   bool
	PostedAt time.Time
}

// Count is one line of a role mix.
type Count struct {
	Label string `json:"label"`
	Count int    `json:"count"`
}

// Board is what one read of a board found. New and Remote are nil when the
// board does not say. Partial means some listed roles could not be read, so a
// role missing from Openings may still be open.
type Board struct {
	Partial  bool
	Total    int
	New      *int
	Remote   *int
	Mix      []Count
	Openings []Opening
}

// listing is an opening as a board lists it, before the department is dropped.
type listing struct {
	Opening
	department string
}

var categoryLabels = map[roles.Category]string{
	roles.Architect:  "Architecture",
	roles.AI:         "AI & machine learning",
	roles.Security:   "Security",
	roles.Data:       "Data",
	roles.DevOps:     "Cloud & DevOps",
	roles.Mobile:     "Mobile",
	roles.Fullstack:  "Full stack",
	roles.Frontend:   "Frontend",
	roles.Backend:    "Backend",
	roles.QA:         "QA & testing",
	roles.ITOps:      "IT support & operations",
	roles.Leadership: "Technology leadership",
	roles.Software:   "Software engineering",
}

// summarize turns a board read in full into its counts and newest titles.
func summarize(found []listing, now time.Time) Board {
	seen := make(map[string]bool, len(found))
	counts := map[string]int{}
	board := Board{Openings: make([]Opening, 0, min(len(found), MaxOpenings))}
	fresh, remote, dated := 0, 0, 0
	for _, item := range found {
		opening, ok := cleanOpening(item.Opening)
		if !ok {
			board.Partial = true
			continue
		}
		if seen[opening.URL] {
			continue
		}
		seen[opening.URL] = true
		board.Openings = append(board.Openings, opening)
		if opening.Remote {
			remote++
		}
		if !opening.PostedAt.IsZero() {
			dated++
			if now.Sub(opening.PostedAt) <= newRoleAge {
				fresh++
			}
		}
		countRole(counts, opening.Title, item.department)
	}
	board.Total = len(board.Openings)
	board.Remote = &remote
	if dated == board.Total {
		board.New = &fresh
	}
	board.Mix = roleMix(counts)
	board.Openings = newestFirst(board.Openings)
	return board
}

// TitleMix counts the technology roles among titles read off a page.
func TitleMix(titles []string) []Count {
	counts := map[string]int{}
	for _, title := range titles {
		countRole(counts, title, "")
	}
	return roleMix(counts)
}

func countRole(counts map[string]int, title, department string) {
	if label := categoryLabels[roles.Classify(title, department)]; label != "" {
		counts[label]++
	}
}

func roleMix(counts map[string]int) []Count {
	mix := make([]Count, 0, len(counts))
	for label, count := range counts {
		mix = append(mix, Count{Label: label, Count: count})
	}
	return topCounts(mix)
}

func topCounts(mix []Count) []Count {
	slices.SortFunc(mix, func(a, b Count) int {
		if a.Count != b.Count {
			return b.Count - a.Count
		}
		return strings.Compare(a.Label, b.Label)
	})
	return mix[:min(len(mix), maxMix)]
}

func newestFirst(openings []Opening) []Opening {
	slices.SortStableFunc(openings, func(a, b Opening) int { return b.PostedAt.Compare(a.PostedAt) })
	return openings[:min(len(openings), MaxOpenings)]
}

func cleanOpening(o Opening) (Opening, bool) {
	o.Title = cleanText(o.Title, maxTitle)
	o.Location = cleanText(o.Location, maxLocation)
	link, err := url.Parse(strings.TrimSpace(o.URL))
	if err != nil || link.Scheme != "https" || link.Hostname() == "" || link.User != nil {
		return o, false
	}
	o.URL = link.String()
	return o, o.Title != "" && utf8.RuneCountInString(o.URL) <= maxURL
}

// cleanText is one line of plain text, at most limit characters long.
func cleanText(s string, limit int) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return ' '
		}
		if !unicode.IsPrint(r) {
			return -1
		}
		return r
	}, strings.ToValidUTF8(s, ""))
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	return strings.TrimSpace(string([]rune(s)[:limit-1])) + "…"
}

// postingParams are the query keys careers sites use to say which job a link
// opens. Everything else in a shared link is dropped: it can carry a session.
var postingParams = map[string]bool{
	"gh_jid": true, "job": true, "jobid": true, "job_id": true, "jid": true, "id": true, "pid": true,
	"req": true, "reqid": true, "requisitionid": true, "career_job_req_id": true, "career_ns": true, "company": true,
}

// SharedOpening checks a title a member's Companion read on this employer's
// careers site. The link must open on that same site.
func SharedOpening(c Company, title, location, rawURL string) (Opening, bool) {
	link, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return Opening{}, false
	}
	owner, ok := Match(rawURL)
	if !ok || owner.Slug != c.Slug {
		return Opening{}, false
	}
	query := link.Query()
	for key := range query {
		if !postingParams[strings.ToLower(key)] {
			query.Del(key)
		}
	}
	link.RawQuery, link.Fragment, link.RawFragment = query.Encode(), "", ""
	if !opensPosting(link) {
		return Opening{}, false
	}
	opening, ok := cleanOpening(Opening{
		Title: title, Location: location, URL: link.String(), Remote: jobparse.InferRemote(location),
	})
	return opening, ok && looksLikeTitle(opening.Title)
}

var (
	jobWord = regexp.MustCompile(`(?i)job|career|position|opening|role|vacanc|requisition|opportunit|posting`)
	// pageLink is the wording of a button or menu item that sits beside the roles.
	pageLink = regexp.MustCompile(`(?i)^(?:(?:learn|read|see|view|show|load) (?:more|all|jobs?|roles?|details|open)|(?:view|see|show|browse|explore|search) (?:our|the|all|jobs?|careers?)|apply(?: now| today| here)?$|save(?: jobs?)?$|share(?: jobs?)?$|(?:job )?details$|back to |sign in|log ?in)`)
)

// opensPosting tells a job's own page from the rest of a careers site: its
// address speaks of jobs and carries the posting's number.
func opensPosting(link *url.URL) bool {
	return jobWord.MatchString(link.Hostname()+link.Path) &&
		(link.RawQuery != "" || strings.ContainsAny(link.Path, "0123456789"))
}

func looksLikeTitle(title string) bool {
	if pageLink.MatchString(title) {
		return false
	}
	letters := 0
	for _, r := range title {
		if unicode.IsLetter(r) {
			letters++
		}
	}
	return letters >= 3 && !strings.Contains(title, "://") && !strings.ContainsAny(title, "@<>")
}
