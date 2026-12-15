package ingest

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// fieldSource is per-field provenance stored in companies.field_sources.
type fieldSource struct {
	Source     string `json:"source"`
	FetchedAt  string `json:"fetched_at"`
	Confidence int    `json:"confidence"`
}

// companyDraft is the mutable merge target for one enrichment pass.
type companyDraft struct {
	Name             string
	LegalName        string
	NormalizedName   string
	Domain           string
	Description      string
	ShortDescription string
	Industry         string
	LogoURL          string
	LogoSource       string
	LogoFetchedAt    pgtype.Timestamptz
	HQCountry        string
	HQRegion         string
	HQCity           string
	EmployeeCount    pgtype.Int4
	EmployeeRange    string
	WebsiteURL       string
	CareersURL       string
	LinkedinURL      string
	Sources          map[string]fieldSource
	Changed          []string
}

func draftFromCompany(c postgres.Company) *companyDraft {
	sources := map[string]fieldSource{}
	if len(c.FieldSources) > 0 {
		_ = json.Unmarshal(c.FieldSources, &sources)
	}
	if sources == nil {
		sources = map[string]fieldSource{}
	}
	domain := ""
	if c.Domain.Valid {
		domain = c.Domain.String
	}
	return &companyDraft{
		Name:             c.Name,
		LegalName:        c.LegalName,
		NormalizedName:   c.NormalizedName,
		Domain:           domain,
		Description:      c.Description,
		ShortDescription: c.ShortDescription,
		Industry:         c.Industry,
		LogoURL:          c.LogoUrl,
		LogoSource:       c.LogoSource,
		LogoFetchedAt:    c.LogoFetchedAt,
		HQCountry:        c.HqCountry,
		HQRegion:         c.HqRegion,
		HQCity:           c.HqCity,
		EmployeeCount:    c.EmployeeCount,
		EmployeeRange:    c.EmployeeRange,
		WebsiteURL:       c.WebsiteUrl,
		CareersURL:       c.CareersUrl,
		LinkedinURL:      c.LinkedinUrl,
		Sources:          sources,
	}
}

// setField upgrades a string field only when the incoming confidence is higher
// than the existing field_sources entry (or the field is empty).
func (d *companyDraft) setField(field, value, source string, confidence int) {
	value = strings.TrimSpace(value)
	if value == "" {
		return
	}
	cur := ""
	switch field {
	case "name":
		cur = d.Name
	case "legal_name":
		cur = d.LegalName
	case "domain":
		cur = d.Domain
	case "description":
		cur = d.Description
	case "short_description":
		cur = d.ShortDescription
	case "industry":
		cur = d.Industry
	case "logo_url":
		cur = d.LogoURL
	case "hq_country":
		cur = d.HQCountry
	case "hq_region":
		cur = d.HQRegion
	case "hq_city":
		cur = d.HQCity
	case "employee_range":
		cur = d.EmployeeRange
	case "website_url":
		cur = d.WebsiteURL
	case "careers_url":
		cur = d.CareersURL
	case "linkedin_url":
		cur = d.LinkedinURL
	default:
		return
	}
	if prev, ok := d.Sources[field]; ok && prev.Confidence > confidence && cur != "" {
		return
	}
	if cur == value {
		d.Sources[field] = fieldSource{
			Source:     source,
			FetchedAt:  time.Now().UTC().Format(time.RFC3339),
			Confidence: confidence,
		}
		return
	}
	switch field {
	case "name":
		d.Name = value
	case "legal_name":
		d.LegalName = value
	case "domain":
		d.Domain = strings.ToLower(value)
	case "description":
		d.Description = value
	case "short_description":
		d.ShortDescription = value
	case "industry":
		d.Industry = value
	case "logo_url":
		d.LogoURL = value
		d.LogoSource = source
		d.LogoFetchedAt = pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}
	case "hq_country":
		d.HQCountry = value
	case "hq_region":
		d.HQRegion = value
	case "hq_city":
		d.HQCity = value
	case "employee_range":
		d.EmployeeRange = value
	case "website_url":
		d.WebsiteURL = value
	case "careers_url":
		d.CareersURL = value
	case "linkedin_url":
		d.LinkedinURL = value
	}
	d.Sources[field] = fieldSource{
		Source:     source,
		FetchedAt:  time.Now().UTC().Format(time.RFC3339),
		Confidence: confidence,
	}
	d.Changed = append(d.Changed, field)
}

func (d *companyDraft) setEmployeeCount(n int32, source string, confidence int) {
	if n <= 0 {
		return
	}
	if prev, ok := d.Sources["employee_count"]; ok && prev.Confidence > confidence && d.EmployeeCount.Valid {
		return
	}
	if d.EmployeeCount.Valid && d.EmployeeCount.Int32 == n {
		d.Sources["employee_count"] = fieldSource{
			Source: source, FetchedAt: time.Now().UTC().Format(time.RFC3339), Confidence: confidence,
		}
		return
	}
	d.EmployeeCount = pgtype.Int4{Int32: n, Valid: true}
	d.Sources["employee_count"] = fieldSource{
		Source: source, FetchedAt: time.Now().UTC().Format(time.RFC3339), Confidence: confidence,
	}
	d.Changed = append(d.Changed, "employee_count")
	if d.EmployeeRange == "" || d.Sources["employee_range"].Confidence <= confidence {
		d.setField("employee_range", employeeRangeBucket(n), source, confidence)
	}
}

func employeeRangeBucket(n int32) string {
	switch {
	case n < 10:
		return "1-10"
	case n < 50:
		return "11-50"
	case n < 200:
		return "51-200"
	case n < 500:
		return "201-500"
	case n < 1000:
		return "501-1000"
	case n < 5000:
		return "1001-5000"
	case n < 10000:
		return "5001-10000"
	default:
		return "10000+"
	}
}

func (d *companyDraft) contentHash() string {
	payload := fmt.Sprintf(
		"%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%v|%s|%s|%s|%s",
		d.Name, d.LegalName, d.NormalizedName, d.Domain, d.Description, d.ShortDescription,
		d.Industry, d.LogoURL, d.HQCountry, d.HQRegion, d.HQCity,
		d.EmployeeRange, d.EmployeeCount.Int32, d.WebsiteURL, d.CareersURL, d.LinkedinURL, d.LogoSource,
	)
	sum := sha256.Sum256([]byte(payload))
	return hex.EncodeToString(sum[:])
}

func (d *companyDraft) fieldSourcesJSON() []byte {
	b, err := json.Marshal(d.Sources)
	if err != nil {
		return []byte("{}")
	}
	return b
}

func (d *companyDraft) snapshotJSON() []byte {
	m := map[string]any{
		"name":              d.Name,
		"legal_name":        d.LegalName,
		"normalized_name":   d.NormalizedName,
		"domain":            d.Domain,
		"description":       d.Description,
		"short_description": d.ShortDescription,
		"industry":          d.Industry,
		"logo_url":          d.LogoURL,
		"logo_source":       d.LogoSource,
		"hq_country":        d.HQCountry,
		"hq_region":         d.HQRegion,
		"hq_city":           d.HQCity,
		"employee_range":    d.EmployeeRange,
		"website_url":       d.WebsiteURL,
		"careers_url":       d.CareersURL,
		"linkedin_url":      d.LinkedinURL,
	}
	if d.EmployeeCount.Valid {
		m["employee_count"] = d.EmployeeCount.Int32
	}
	b, _ := json.Marshal(m)
	return b
}

func (d *companyDraft) enrichmentStatus() string {
	filled := 0
	checks := []string{d.ShortDescription, d.Industry, d.WebsiteURL, d.Domain, d.LogoURL, d.HQCountry, d.EmployeeRange}
	for _, v := range checks {
		if strings.TrimSpace(v) != "" {
			filled++
		}
	}
	switch {
	case filled >= 5:
		return "enriched"
	case filled >= 2:
		return "partial"
	default:
		return "pending"
	}
}

func (d *companyDraft) confidenceScore() int16 {
	n := 0
	for _, fs := range d.Sources {
		n += fs.Confidence
	}
	if len(d.Sources) == 0 {
		return 0
	}
	avg := n / len(d.Sources)
	if avg > 100 {
		avg = 100
	}
	return int16(avg)
}

func uniqueSorted(in []string) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0, len(in))
	for _, s := range in {
		if _, ok := seen[s]; ok {
			continue
		}
		seen[s] = struct{}{}
		out = append(out, s)
	}
	sort.Strings(out)
	return out
}
