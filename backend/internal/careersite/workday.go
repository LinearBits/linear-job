package careersite

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

// Workday boards run to thousands of roles, twenty to an answer. The first
// answer already carries the total and the counts by job family, so the reader
// stops after a few pages and the web links to the board for the rest.
const (
	workdayPageSize = 20
	workdayPages    = 3
)

type workdayPage struct {
	Total    int `json:"total"`
	Postings []struct {
		Title      string `json:"title"`
		Path       string `json:"externalPath"`
		Location   string `json:"locationsText"`
		PostedOn   string `json:"postedOn"`
		RemoteType string `json:"remoteType"`
	} `json:"jobPostings"`
	Facets []workdayFacet `json:"facets"`
}

type workdayFacet struct {
	Parameter string `json:"facetParameter"`
	Values    []struct {
		Label string `json:"descriptor"`
		Count int    `json:"count"`
	} `json:"values"`
}

func readWorkday(ctx context.Context, f fetcher, token string) (Board, error) {
	host, site, _ := strings.Cut(token, "/")
	tenant, _, _ := strings.Cut(host, ".")
	origin := "https://" + host + ".myworkdayjobs.com"
	endpoint := origin + "/wday/cxs/" + url.PathEscape(tenant) + "/" + url.PathEscape(site) + "/jobs"

	var found []listing
	var first workdayPage
	skipped, cutShort := 0, false
	oldest, ordered := time.Duration(0), true
	for page := range workdayPages {
		query, err := json.Marshal(map[string]any{
			"appliedFacets": map[string]any{}, "limit": workdayPageSize, "offset": page * workdayPageSize, "searchText": "",
		})
		if err != nil {
			return Board{}, err
		}
		var answer workdayPage
		err = f.fetch(ctx, http.MethodPost, endpoint, bytes.NewReader(query), func(body io.Reader) error {
			return json.NewDecoder(body).Decode(&answer)
		})
		if err != nil {
			if page > 0 {
				cutShort = true
				break
			}
			return Board{}, err
		}
		if page == 0 {
			first = answer
		}
		for _, p := range answer.Postings {
			if p.Path == "" {
				skipped++
				continue
			}
			age, dated := workdayAge(p.PostedOn)
			ordered = ordered && dated && age >= oldest
			oldest = max(oldest, age)
			item := listing{Opening: Opening{
				Title: p.Title, URL: origin + "/" + site + p.Path, Location: p.Location,
				Remote: remoteLabel(p.RemoteType) || jobparse.InferRemote(p.Location),
			}}
			if dated {
				item.PostedAt = f.now.Add(-age).Truncate(24 * time.Hour)
			}
			found = append(found, item)
		}
		if len(answer.Postings) < workdayPageSize || len(found) >= first.Total {
			break
		}
	}

	board, err := readBoard(found, skipped, f.now)
	if err != nil {
		return Board{}, err
	}
	board.Partial = board.Partial || cutShort
	complete := len(found) >= first.Total
	board.Total = max(first.Total, board.Total)
	// The board lists newest first. A partial read counts the week's new roles
	// only when it went past them.
	if !complete && (!ordered || oldest <= newRoleAge) {
		board.New = nil
	}
	if !complete {
		board.Remote = nil
	}
	for _, facet := range first.Facets {
		switch strings.ToLower(facet.Parameter) {
		case "jobfamilygroup":
			board.Mix = board.Mix[:0]
			for _, value := range facet.Values {
				if label := cleanText(value.Label, 60); label != "" && value.Count > 0 {
					board.Mix = append(board.Mix, Count{Label: label, Count: value.Count})
				}
			}
			board.Mix = topCounts(board.Mix)
		case "remotetype":
			remote := 0
			for _, value := range facet.Values {
				if remoteLabel(value.Label) {
					remote += value.Count
				}
			}
			board.Remote = &remote
		}
	}
	return board, nil
}

func remoteLabel(label string) bool {
	label = strings.ToLower(label)
	return strings.Contains(label, "remote") && !strings.Contains(label, "hybrid") && !strings.Contains(label, "not ")
}

var workdayDaysAgo = regexp.MustCompile(`(\d+)\+? days? ago`)

// workdayAge reads "Posted Today", "Posted Yesterday" and "Posted 30+ Days Ago".
func workdayAge(posted string) (time.Duration, bool) {
	posted = strings.ToLower(posted)
	switch {
	case strings.Contains(posted, "today"):
		return 0, true
	case strings.Contains(posted, "yesterday"):
		return 24 * time.Hour, true
	}
	if m := workdayDaysAgo.FindStringSubmatch(posted); m != nil {
		days, err := strconv.Atoi(m[1])
		return time.Duration(days) * 24 * time.Hour, err == nil && days < 10_000
	}
	return 0, false
}
