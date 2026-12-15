package jobs

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"hash/fnv"
	"strconv"
	"strings"
)

// boardSortKeyLen is the width of ListJobtraceJobs' sort_key tuple.
const boardSortKeyLen = 9

var errBoardCursor = errors.New("invalid cursor")

// boardCursor is the keyset cursor the board hands out as nextCursor: the
// last row's sort key, the sort it belongs to and a fingerprint of the
// filters, so a cursor is only ever replayed against the search it came from.
type boardCursor struct {
	Version int      `json:"v"`
	Sort    string   `json:"s"`
	Filter  string   `json:"f"`
	Key     []string `json:"k"`
}

// sortKeyValues reads a row's sort_key (a JSON array of numbers and strings)
// as the text values the query's after_key parameter takes.
func sortKeyValues(raw string) ([]string, error) {
	dec := json.NewDecoder(strings.NewReader(raw))
	dec.UseNumber()
	var values []any
	if err := dec.Decode(&values); err != nil {
		return nil, err
	}
	if len(values) != boardSortKeyLen {
		return nil, errBoardCursor
	}
	out := make([]string, len(values))
	for i, v := range values {
		switch t := v.(type) {
		case json.Number:
			out[i] = t.String()
		case string:
			out[i] = t
		case nil:
			out[i] = ""
		default:
			return nil, errBoardCursor
		}
	}
	return out, nil
}

// encodeBoardCursor builds the cursor continuing after the row with sortKey.
func encodeBoardCursor(f JobFilter, sortKey string) (string, error) {
	key, err := sortKeyValues(sortKey)
	if err != nil {
		return "", err
	}
	raw, err := json.Marshal(boardCursor{Version: 1, Sort: f.Sort, Filter: boardCursorFingerprint(f), Key: key})
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

// decodeBoardCursor returns the after_key a cursor carries, rejecting one
// minted for another sort or other filters.
func decodeBoardCursor(f JobFilter, cursor string) ([]string, error) {
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(cursor))
	if err != nil || len(raw) > 4096 {
		return nil, errBoardCursor
	}
	var c boardCursor
	if err := json.Unmarshal(raw, &c); err != nil || c.Version != 1 || len(c.Key) != boardSortKeyLen {
		return nil, errBoardCursor
	}
	if c.Sort != f.Sort || c.Filter != boardCursorFingerprint(f) {
		return nil, errBoardCursor
	}
	for i, v := range c.Key {
		if !validSortKeyValue(i, v) {
			return nil, errBoardCursor
		}
	}
	return c.Key, nil
}

// validSortKeyValue checks one sort-key value against its SQL type, so a
// tampered cursor answers 400 instead of failing the query.
func validSortKeyValue(i int, v string) bool {
	switch {
	case i < 3:
		_, err := strconv.Atoi(v)
		return err == nil
	case i == 3 || i == 4 || i == 7:
		_, err := strconv.ParseFloat(v, 64)
		return err == nil
	case i == 8:
		return len(v) == 36 && strings.Count(v, "-") == 4
	}
	return len(v) <= 1024
}

// The v1 cursor fingerprint is a wire format. Keep existing cursors
// valid even when the in-memory board cache changes its encoding.
func boardCursorV1Fields(f JobFilter) string {
	includeRemote := ""
	if f.IncludeRemote != nil {
		includeRemote = strconv.FormatBool(*f.IncludeRemote)
	}
	return strings.Join([]string{
		f.Country, f.Remote, f.Status, f.Source, f.Location, f.Department,
		f.WorkMode, f.EmploymentType, strings.Join(f.ContractTypes, ","), f.PayUnit, f.Seniority,
		strconv.Itoa(int(f.SalaryMin)), strconv.Itoa(int(f.SalaryMax)), f.SalaryCurrency,
		f.Sponsorship, strings.Join(f.Benefits, ","), f.Industry, f.CompanySize, f.ApplicationChannel,
		strconv.Itoa(int(f.PostedWithinDays)), strconv.Itoa(int(f.PostedWithinHours)),
		strings.Join(f.ExcludedCompanies, ","), strings.Join(f.ExcludedSkills, ","),
		strings.Join(f.Roles, ","), strconv.Itoa(int(f.ChangedWithinDays)), f.GhostRisk, f.Sort,
		strings.Join(f.Skills, ","), strconv.FormatFloat(f.Lat, 'f', 4, 64),
		strconv.FormatFloat(f.Lng, 'f', 4, 64), strconv.FormatFloat(f.RadiusKm, 'f', 2, 64),
		includeRemote, strconv.Itoa(int(f.Limit)), strconv.Itoa(int(f.Offset)),
		strconv.FormatBool(f.ExcludeClearance), strconv.FormatBool(f.PayDisclosed),
		strconv.FormatBool(f.ApplyableOnly), strings.Join(f.SponsorshipOKCountries, ","),
		strconv.FormatBool(f.ExcludeCitizenship), strings.Join(f.CitizenshipBarred, ","),
		strings.Join(f.CitizenOfCountries, ","),
	}, "\x00")
}

// boardCursorFingerprint hashes every filter that decides the board's rows
// and their order (not the page size or position).
// The request's filter and the one the repository minted the cursor from
// differ only by normalizeRemoteScope, which is applied here to both.
func boardCursorFingerprint(f JobFilter) string {
	f.Limit, f.Offset, f.AfterKey = 0, 0, nil
	f.normalizeRemoteScope()
	h := fnv.New64a()
	_, _ = h.Write([]byte(boardCursorV1Fields(f)))
	for _, v := range []string{f.Q, f.Company, f.ResumeID, strconv.Itoa(int(f.MatchFloor)), f.MutedBy, f.ViewerProfileID} {
		_, _ = h.Write([]byte{0})
		_, _ = h.Write([]byte(v))
	}
	return strconv.FormatUint(h.Sum64(), 36)
}

// nextBoardCursor is the cursor after a full page's last row, or "" when the
// page is short (no more rows) or the sort is the internal alert scan.
func nextBoardCursor(f JobFilter, rows int, lastSortKey string) string {
	if f.Limit <= 0 || rows < int(f.Limit) || f.Sort == "first_seen" || lastSortKey == "" {
		return ""
	}
	cursor, err := encodeBoardCursor(f, lastSortKey)
	if err != nil {
		return ""
	}
	return cursor
}
