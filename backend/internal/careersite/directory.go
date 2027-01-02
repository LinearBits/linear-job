// Package careersite knows the employers in the Linear Jobs company directory
// and counts the roles open on their public job boards.
//
// Nothing here crawls. The caller reads one board at a time, when a member
// looks at that employer, and keeps role titles only: descriptions are thrown
// away as the answer is decoded.
package careersite

import (
	_ "embed"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"sync"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"github.com/LinearBits/linear-job/internal/jobparse"
)

// companiesJSON is the web's company directory, written by
// scripts/export-companies-radar.mjs to both places.
//
//go:embed companies.json
var companiesJSON []byte

// Company is one employer in the directory.
type Company struct {
	Name     string   `json:"n"`
	Slug     string   `json:"s"`
	Provider string   `json:"p"`
	Token    string   `json:"t"`
	URL      string   `json:"u"`
	Domain   string   `json:"d"`
	Kinds    []string `json:"k"`
	Industry string   `json:"i,omitempty"`
}

// Readable reports whether the employer's hiring platform publishes its open
// roles to any client, so the server may count them. The other employers are
// known only from the pages members read with Job Companion.
func (c Company) Readable() bool {
	_, ok := boardReaders[c.Provider]
	return ok && jobparse.ValidBoardToken(c.Provider, c.Token)
}

type directory struct {
	bySlug  map[string]Company
	byBoard map[string]string
	// byNameWord lists the employers whose name has a word in it.
	byNameWord map[string][]string
	// byName finds an employer by its nameKey.
	byName map[string]string
	// byHost holds careers hosts and company domains. A host two employers
	// share maps to "", so a link on it names neither.
	byHost        map[string]string
	byKind        map[string][]string
	byIndustry    map[string][]string
	readableSlugs []string
}

var loadDirectory = sync.OnceValue(func() directory {
	var file struct {
		Companies []Company `json:"companies"`
	}
	if err := json.Unmarshal(companiesJSON, &file); err != nil {
		panic("careersite: companies.json: " + err.Error())
	}
	d := directory{
		bySlug:  make(map[string]Company, len(file.Companies)),
		byBoard: make(map[string]string, len(file.Companies)),
		byHost:  map[string]string{},

		byNameWord: map[string][]string{},
		byName:     make(map[string]string, len(file.Companies)),
		byKind:     map[string][]string{},
		byIndustry: map[string][]string{},
	}
	for _, c := range file.Companies {
		d.bySlug[c.Slug] = c
		d.byBoard[boardKey(c.Provider, c.Token)] = c.Slug
		d.byName[nameKey(c.Name)] = c.Slug
		if short, _, found := strings.Cut(c.Name, " ("); found {
			d.byName[nameKey(short)] = c.Slug
		}
		if len(c.Kinds) == 0 {
			d.byKind["direct"] = append(d.byKind["direct"], c.Slug)
		} else {
			for _, k := range c.Kinds {
				d.byKind[k] = append(d.byKind[k], c.Slug)
			}
		}
		if c.Industry != "" {
			d.byIndustry[c.Industry] = append(d.byIndustry[c.Industry], c.Slug)
		}
		if c.Readable() {
			d.readableSlugs = append(d.readableSlugs, c.Slug)
		}
		for _, word := range strings.FieldsFunc(strings.ToLower(c.Name), isNotWord) {
			if !slices.Contains(d.byNameWord[word], c.Slug) {
				d.byNameWord[word] = append(d.byNameWord[word], c.Slug)
			}
		}
		for _, host := range c.hosts() {
			if owner, taken := d.byHost[host]; taken && owner != c.Slug {
				d.byHost[host] = ""
				continue
			}
			d.byHost[host] = c.Slug
		}
	}
	for k := range d.byKind {
		slices.Sort(d.byKind[k])
	}
	for ind := range d.byIndustry {
		slices.Sort(d.byIndustry[ind])
	}
	slices.Sort(d.readableSlugs)
	return d
})

// nameEndings are words at the end of a company's name that people leave out.
var nameEndings = []string{
	"inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "gmbh", "plc", "co", "company", "and",
}

// nameKey is the same for every usual way to write one company's name: case,
// accents, spaces, punctuation, "&", a leading "The" and endings such as Inc
// do not matter. It is "" when the name has no letter or digit.
func nameKey(name string) string {
	plain := strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}
		return r
	}, norm.NFD.String(strings.ToLower(name)))
	words := strings.FieldsFunc(strings.ReplaceAll(plain, "&", " and "), isNotWord)
	if len(words) > 1 && words[0] == "the" {
		words = words[1:]
	}
	for len(words) > 1 && slices.Contains(nameEndings, words[len(words)-1]) {
		words = words[:len(words)-1]
	}
	return strings.Join(words, "")
}

// SlugsOf lists, in order, the employers these names stand for. A name that is
// not in the directory is left out.
func SlugsOf(names []string) []string {
	slugs := []string{}
	for _, name := range names {
		if slug, ok := loadDirectory().byName[nameKey(name)]; ok {
			slugs = append(slugs, slug)
		}
	}
	slices.Sort(slugs)
	return slices.Compact(slugs)
}

func isNotWord(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) }

func boardKey(provider, token string) string {
	return provider + "::" + strings.ToLower(token)
}

// hosts are the sites that belong to this employer alone.
func (c Company) hosts() []string {
	var hosts []string
	add := func(raw string) {
		if !strings.Contains(raw, "://") {
			raw = "https://" + raw
		}
		if u, err := url.Parse(raw); err == nil && strings.Contains(u.Hostname(), ".") {
			if host := bareHost(u); !slices.Contains(hosts, host) {
				hosts = append(hosts, host)
			}
		}
	}
	if c.Domain != "" {
		add(c.Domain)
	}
	if c.URL != "" {
		add(c.URL)
	}
	switch c.Provider {
	case "career_jsonld", "successfactors", "eightfold":
		add(c.Token)
	case "oraclehcm":
		tenant, _, _ := strings.Cut(c.Token, "/")
		add(tenant + ".oraclecloud.com")
	case "amazon":
		add("amazon.jobs")
	case "atlassian":
		add("atlassian.com")
	}
	return hosts
}

func bareHost(u *url.URL) string {
	return strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
}

// Find returns the employer with this directory slug.
func Find(slug string) (Company, bool) {
	c, ok := loadDirectory().bySlug[slug]
	return c, ok
}

// SlugsOfKind lists the employers of one kind (consulting, government or
// staffing); "direct" is every employer that hires for itself.
func SlugsOfKind(kind string) []string {
	return slices.Clone(loadDirectory().byKind[kind])
}

// SlugsOfIndustry lists the employers in one business field (for example
// "medical", "financial", "staffing", "business", "technology").
func SlugsOfIndustry(industry string) []string {
	wanted := strings.ToLower(strings.TrimSpace(industry))
	if wanted == "" {
		return nil
	}
	return slices.Clone(loadDirectory().byIndustry[wanted])
}

// ReadableSlugs returns every directory employer whose public job board the
// server can read, sorted by slug.
func ReadableSlugs() []string {
	return slices.Clone(loadDirectory().readableSlugs)
}

// SlugsNamed lists the employers with this word in their name. Words under three
// letters name nobody.
func SlugsNamed(word string) []string {
	if len(word) < 3 {
		return nil
	}
	return slices.Clone(loadDirectory().byNameWord[strings.ToLower(word)])
}

// Match names the employer whose careers site a link is on: its board on a
// known hiring platform, its careers host, or its own domain.
func Match(rawURL string) (Company, bool) {
	d := loadDirectory()
	if ref, ok := jobparse.ParseATSBoardURL(rawURL); ok {
		slug, known := d.byBoard[boardKey(ref.Provider, ref.Token)]
		return d.bySlug[slug], known
	}
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || u.Hostname() == "" {
		return Company{}, false
	}
	for host := bareHost(u); strings.Contains(host, "."); _, host, _ = strings.Cut(host, ".") {
		if slug, known := d.byHost[host]; known {
			return d.bySlug[slug], slug != ""
		}
	}
	return Company{}, false
}
