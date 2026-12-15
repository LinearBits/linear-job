package ingest

import (
	"bytes"
	"encoding/json"
	"net/url"
	"strconv"
	"strings"
	"unicode"
)

func dedupeRawJobsByKey(in []RawJob) []RawJob {
	out := make([]RawJob, 0, len(in))
	seen := make(map[string]bool, len(in))
	for _, j := range in {
		key := firstNonEmpty(strings.TrimSpace(j.ExternalID), strings.TrimSpace(j.ApplyURL))
		if key == "" {
			key = strings.ToLower(strings.TrimSpace(j.Title)) + "|" + strings.ToLower(strings.TrimSpace(j.Location))
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, j)
	}
	return out
}

// extractJSONLDJobs parses <script type="application/ld+json"> blocks in HTML
// and converts every schema.org/JobPosting node into RawJob.
func extractJSONLDJobs(htmlBytes []byte, pageURL string) []RawJob {
	matches := jsonLDScriptRe.FindAllSubmatch(htmlBytes, -1)
	if len(matches) == 0 {
		return nil
	}
	var nodes []map[string]any
	for _, m := range matches {
		raw := strings.TrimSpace(string(m[1]))
		if raw == "" {
			continue
		}
		var doc any
		if err := json.Unmarshal([]byte(raw), &doc); err != nil {
			if err := json.Unmarshal(escapeJSONStringControls([]byte(raw)), &doc); err != nil {
				continue
			}
		}
		collectJSONLDNodes(doc, &nodes)
	}
	type posting struct {
		node                       map[string]any
		title, applyURL, id, urlID string
	}
	var postings []posting
	sharedURL := map[string]int{}
	for _, n := range nodes {
		if !isJobPostingType(n["@type"]) {
			continue
		}
		title := jsonString(n["title"])
		if title == "" {
			title = jsonString(n["name"])
		}
		title = strings.TrimSpace(title)
		if title == "" {
			continue
		}
		applyURL := jsonLDPostingURL(jsonString(n["url"]), pageURL)
		if applyURL == "" {
			continue
		}
		p := posting{
			node:     n,
			title:    title,
			applyURL: applyURL,
			id:       firstNonEmpty(jsonString(n["identifier"]), jsonStringMapVal(n["identifier"], "value")),
		}
		if p.id == "" {
			p.urlID = firstNonEmpty(CanonicalizeApplyURL(p.applyURL), p.applyURL)
			sharedURL[p.urlID]++
		}
		postings = append(postings, p)
	}
	var out []RawJob
	seen := map[string]int{}
	for _, p := range postings {
		n, title := p.node, p.title
		loc, remote := parseJSONLDLocation(n)
		// A posting is its identifier, else its canonical URL, else (several
		// postings on one URL) that URL with its title and location, numbered
		// in page order when those repeat. Its position among the page's nodes
		// is no part of it: an added node used to renumber, and so re-add,
		// every posting after it.
		extID := p.id
		if extID == "" && sharedURL[p.urlID] > 1 {
			extID = jsonLDSharedURLID(p.urlID, title, loc)
			if seen[extID] > 0 {
				seen[extID]++
				extID = extID + "~" + strconv.Itoa(seen[extID])
			}
		} else if extID == "" {
			extID = p.urlID
		}
		if seen[extID] > 0 {
			continue
		}
		seen[extID] = 1
		desc := htmlToText(jsonString(n["description"]))
		salMin, salMax, salCur, salUnit := parseJSONLDSalary(n["baseSalary"])
		out = append(out, finishJob(RawJob{
			ExternalID:     extID,
			Title:          title,
			Location:       expandLocationCountryCodes(loc),
			Remote:         remote,
			Department:     jsonStringMapVal(n["occupationalCategory"], "name"),
			ApplyURL:       p.applyURL,
			Description:    desc,
			PostedAt:       parseFeedTime(jsonString(n["datePosted"])),
			EmploymentType: jsonString(n["employmentType"]),
			SalaryMin:      salMin,
			SalaryMax:      salMax,
			SalaryCurrency: salCur,
			SalaryUnit:     salUnit,
		}))
	}
	return out
}

// jsonLDPostingURL resolves the apply link or falls back to its source page.
func jsonLDPostingURL(own, pageURL string) string {
	base, _ := url.Parse(strings.TrimSpace(pageURL))
	ref, err := url.Parse(strings.TrimSpace(firstNonEmpty(own, pageURL)))
	if err == nil {
		if base != nil {
			ref = base.ResolveReference(ref)
		}
		if isJSONLDPostingURL(ref) {
			return ref.String()
		}
	}
	if isJSONLDPostingURL(base) {
		return base.String()
	}
	return ""
}

func isJSONLDPostingURL(u *url.URL) bool {
	return u != nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil
}

// jsonLDSharedURLID names one of several postings published on one URL by
// its title and, when it has one, its location.
func jsonLDSharedURLID(postingURL, title, location string) string {
	id := postingURL + "#" + jsonLDSlug(title)
	if location != "" {
		id += "@" + jsonLDSlug(location)
	}
	return id
}

// jsonLDSlug lowercases s and joins its runs of letters and digits with "-".
func jsonLDSlug(s string) string {
	return strings.Join(strings.FieldsFunc(strings.ToLower(s), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}), "-")
}

// Some careers publishers emit literal newlines in descriptions. Escaping only
// string control bytes preserves the document's keys, values and structure.
func escapeJSONStringControls(raw []byte) []byte {
	var out bytes.Buffer
	inString, escaped := false, false
	const hex = "0123456789abcdef"
	for _, b := range raw {
		if inString && !escaped && b < 0x20 {
			out.WriteString(`\u00`)
			out.WriteByte(hex[b>>4])
			out.WriteByte(hex[b&15])
			continue
		}
		out.WriteByte(b)
		if escaped {
			escaped = false
		} else if inString && b == '\\' {
			escaped = true
		} else if b == '"' {
			inString = !inString
		}
	}
	return out.Bytes()
}

func collectJSONLDNodes(v any, out *[]map[string]any) {
	switch x := v.(type) {
	case map[string]any:
		*out = append(*out, x)
		if g, ok := x["@graph"]; ok {
			collectJSONLDNodes(g, out)
		}
	case []any:
		for _, item := range x {
			collectJSONLDNodes(item, out)
		}
	}
}

func isJobPostingType(t any) bool {
	switch v := t.(type) {
	case string:
		return strings.EqualFold(v, "JobPosting") || strings.HasSuffix(strings.ToLower(v), "/jobposting")
	case []any:
		for _, item := range v {
			if isJobPostingType(item) {
				return true
			}
		}
	}
	return false
}

func jsonString(v any) string {
	switch x := v.(type) {
	case string:
		return strings.TrimSpace(x)
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	}
	return ""
}

func jsonStringMapVal(v any, key string) string {
	if s := jsonString(v); s != "" {
		return s
	}
	if m, ok := v.(map[string]any); ok {
		return jsonString(m[key])
	}
	return ""
}

func parseJSONLDLocation(n map[string]any) (string, bool) {
	remote := strings.EqualFold(jsonString(n["jobLocationType"]), "TELECOMMUTE")
	var parts []string
	appendPlace := func(p any) {
		m, ok := p.(map[string]any)
		if !ok {
			return
		}
		if addr, ok := m["address"].(map[string]any); ok {
			city := jsonString(addr["addressLocality"])
			region := jsonString(addr["addressRegion"])
			country := jsonString(addr["addressCountry"])
			if country == "" {
				country = jsonStringMapVal(addr["addressCountry"], "name")
			}
			line := strings.Join(nonEmptyStrings(city, region, country), ", ")
			if line != "" {
				parts = append(parts, line)
			}
		} else if name := jsonString(m["name"]); name != "" {
			parts = append(parts, name)
		}
	}
	switch jl := n["jobLocation"].(type) {
	case []any:
		for _, item := range jl {
			appendPlace(item)
		}
	default:
		appendPlace(jl)
	}
	loc := strings.Join(parts, "; ")
	if remote && loc == "" {
		loc = "Remote"
	}
	return loc, remote || inferRemote(loc)
}

func parseJSONLDSalary(raw any) (int, int, string, string) {
	m, ok := raw.(map[string]any)
	if !ok {
		return 0, 0, "", ""
	}
	currency := strings.ToUpper(jsonString(m["currency"]))
	val, _ := m["value"].(map[string]any)
	if val == nil {
		val = m
	}
	minVal := parseAnyNumber(val["minValue"])
	maxVal := parseAnyNumber(val["maxValue"])
	if minVal == 0 && maxVal == 0 {
		single := parseAnyNumber(val["value"])
		minVal, maxVal = single, single
	}
	unit := mapSalaryIntervalUnit(jsonString(val["unitText"]))
	return minVal, maxVal, currency, unit
}

func parseAnyNumber(v any) int {
	switch x := v.(type) {
	case float64:
		return int(x)
	case float32:
		return int(x)
	case int:
		return x
	case int32:
		return int(x)
	case int64:
		return int(x)
	case json.Number:
		if i, err := x.Int64(); err == nil {
			return int(i)
		}
		if f, err := x.Float64(); err == nil {
			return int(f)
		}
	case string:
		n, _ := parseMoney(x)
		return n
	}
	return 0
}
