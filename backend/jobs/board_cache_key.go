package jobs

import (
	"encoding/json"
	"strings"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func canCachePublicBoardListing(f JobFilter, pastPaging bool) bool {
	return !pastPaging &&
		len(f.AfterKey) == 0 &&
		f.Q == "" &&
		f.Company == "" &&
		f.MutedBy == "" &&
		f.ViewerProfileID == "" &&
		f.ResumeID == "" &&
		f.MatchFloor == 0 &&
		f.priorityAlertSearchID == "" &&
		f.SeenAfter == nil
}

type publicBoardKey struct {
	Filters                   postgres.CountJobtraceJobsParams
	Location                  string
	IncludeRemote             *bool
	Sort                      string
	Limit, Offset             int32
	SkipAggregates, CountOnly bool
}

func publicBoardCacheKey(f JobFilter) string {
	// The request validates finite coordinates. Keep raw location and the
	// remote override because country inference happens in the repository.
	key, _ := json.Marshal(publicBoardKey{
		Filters: countJobtraceParams(f), Location: f.Location, IncludeRemote: f.IncludeRemote,
		Sort: f.Sort, Limit: f.Limit, Offset: f.Offset,
		SkipAggregates: f.SkipAggregates, CountOnly: f.CountOnly,
	})
	return string(key)
}

// appendNormalizedValues adds whole values (lower-cased, deduplicated) to a
// normalized list, keeping splitNormalizedList's 50-value cap.
func appendNormalizedValues(list, values []string) []string {
	seen := make(map[string]bool, len(list))
	for _, value := range list {
		seen[value] = true
	}
	for _, value := range values {
		key := strings.ToLower(strings.TrimSpace(value))
		if key == "" || seen[key] || len(list) >= 50 {
			continue
		}
		seen[key] = true
		list = append(list, key)
	}
	return list
}

func splitNormalizedList(raw string, preserveCase bool) []string {
	var out []string
	seen := map[string]bool{}
	for _, value := range strings.Split(raw, ",") {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		key := strings.ToLower(value)
		if seen[key] {
			continue
		}
		seen[key] = true
		if !preserveCase {
			value = key
		}
		out = append(out, value)
		if len(out) == 50 {
			break
		}
	}
	return out
}
