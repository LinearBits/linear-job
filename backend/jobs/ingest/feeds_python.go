package ingest

import (
	"context"
	"fmt"
	"html"
	"regexp"
	"strings"
)

// FetchPythonJobs pulls roles from the official Python Software Foundation RSS feed.
func FetchPythonJobs(ctx context.Context, limit int) ([]CompanyJob, error) {
	limit = effectiveFetchCap(limit)
	var feed struct {
		Channel struct {
			Items []struct {
				Title       string `xml:"title"`
				Link        string `xml:"link"`
				GUID        string `xml:"guid"`
				Description string `xml:"description"`
				PubDate     string `xml:"pubDate"`
			} `xml:"item"`
		} `xml:"channel"`
	}
	if err := fetchXML(ctx, pythonJobsFeedURL, &feed); err != nil {
		return nil, fmt.Errorf("pythonjobs: %w", err)
	}
	out := make([]CompanyJob, 0, min(limit, len(feed.Channel.Items)))
	for _, item := range feed.Channel.Items {
		title, company, location := pythonJobTitle(html.UnescapeString(item.Title))
		if title == "" {
			continue
		}
		listed, description := pythonJobDescription(item.Description)
		if location == "" {
			location = listed
		}
		extID := strings.TrimSpace(item.GUID)
		if extID == "" {
			extID = strings.TrimSpace(item.Link)
		}
		if extID == "" {
			continue
		}
		job := RawJob{
			ExternalID:  "pythonjobs-" + extID,
			Title:       title,
			Location:    expandLocationCountryCodes(location),
			Remote:      inferRemote(location) || strings.Contains(strings.ToLower(item.Description), "remote"),
			ApplyURL:    strings.TrimSpace(item.Link),
			Description: htmlToText(description),
			PostedAt:    parseFeedTime(item.PubDate),
			Tags:        []string{"python"},
		}
		out = append(out, feedJob(company, "", job))
	}
	return capNewest(out, limit), nil
}

// pythonCompanySuffixRe is a legal-form suffix written after its own comma
// ("Acme, Inc."): part of the company, not the company itself.
var pythonCompanySuffixRe = regexp.MustCompile(`(?i)^(?:inc|llc|l\.l\.c|ltd|limited|co|corp|corporation|plc|llp|gmbh|ag|s\.a|b\.v|pvt\.? ltd|pty\.? ltd)\.?$`)

// pythonJobTitle splits a python.org feed title, "<role>, <company>". The
// role may hold commas and parentheses of its own ("Research Scientist,
// Coordinated Networks, TGScope"; "Intern (Python / Full-Stack), Nestack"),
// so the company is the text after the last comma, or the last two segments
// when the last is only a legal suffix. A "(...)" closing the company is a
// location, as older titles wrote it.
func pythonJobTitle(raw string) (title, company, location string) {
	raw = strings.Join(strings.Fields(raw), " ")
	cut := strings.LastIndex(raw, ",")
	if prev := strings.LastIndex(raw[:max(cut, 0)], ","); prev >= 0 && pythonCompanySuffixRe.MatchString(strings.TrimSpace(raw[cut+1:])) {
		cut = prev
	}
	if cut <= 0 || strings.TrimSpace(raw[cut+1:]) == "" {
		return strings.TrimSpace(strings.TrimSuffix(raw, ",")), "Python Community", ""
	}
	title, company = strings.TrimSpace(raw[:cut]), strings.TrimSpace(raw[cut+1:])
	if open := strings.LastIndex(company, "("); open > 0 && strings.HasSuffix(company, ")") {
		location = strings.TrimSpace(company[open+1 : len(company)-1])
		company = strings.TrimSpace(company[:open])
	}
	return title, company, location
}

// pythonJobDescription splits the line python.org writes before a posting's
// markup, its location ("Berlin, Berlin, Germany"), from the posting. A body
// without markup is all posting.
func pythonJobDescription(raw string) (location, description string) {
	trimmed := strings.TrimSpace(raw)
	markup := strings.IndexByte(trimmed, '<')
	if markup <= 0 {
		return "", raw
	}
	first, _, _ := strings.Cut(trimmed[:markup], "\n")
	line := strings.TrimSpace(html.UnescapeString(first))
	if line == "" || len(line) > 120 {
		return "", raw
	}
	return line, strings.TrimSpace(trimmed[len(first):])
}
