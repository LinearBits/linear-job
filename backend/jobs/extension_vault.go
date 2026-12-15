package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// vaultExtraKeys are the vault fields stored as keys of the applicant
// profile's extra object. The API reports them as top-level profile fields
// and only those fields write them: a client's copy of extra never does.
var vaultExtraKeys = []string{"firstName", "lastName", "preferredName", "noticePeriod", "languages", "certifications"}

const (
	maxVaultLanguages      = 20
	maxVaultCertifications = 30
	maxVaultResumeEntries  = 10
	maxVaultItemLen        = 120
	maxVaultSummaryLen     = 1000
)

var vaultYearPattern = regexp.MustCompile(`^(19|20)[0-9]{2}$`)

type ProfileLanguage struct {
	Language    string `json:"language"`
	Proficiency string `json:"proficiency"`
}

type ProfileCertification struct {
	Name   string    `json:"name"`
	Issuer string    `json:"issuer"`
	Year   vaultYear `json:"year"`
}

// vaultYear is a four-digit year as a string, or "". It accepts a JSON number
// or string.
type vaultYear string

func (y *vaultYear) UnmarshalJSON(raw []byte) error {
	var n json.Number
	if err := json.Unmarshal(raw, &n); err == nil {
		*y = vaultYear(n.String())
		return nil
	}
	var s *string
	if err := json.Unmarshal(raw, &s); err != nil {
		return err
	}
	if s == nil {
		*y = ""
	} else {
		*y = vaultYear(*s)
	}
	return nil
}

type vaultWorkEntry struct {
	Company   string `json:"company"`
	Title     string `json:"title"`
	Location  string `json:"location"`
	StartDate string `json:"startDate"`
	EndDate   string `json:"endDate"`
	Current   bool   `json:"current"`
	Summary   string `json:"summary"`
}

type vaultEducationEntry struct {
	School    string `json:"school"`
	Degree    string `json:"degree"`
	Field     string `json:"field"`
	StartDate string `json:"startDate"`
	EndDate   string `json:"endDate"`
}

type applicantProfileJSON ApplicantProfile

// MarshalJSON reports the vault fields stored in Extra at the top level and
// leaves them out of extra.
func (p ApplicantProfile) MarshalJSON() ([]byte, error) {
	out := applicantProfileJSON(p)
	loadVaultFields((*ApplicantProfile)(&out))
	out.Extra = withoutExtraKeys(out.Extra, vaultExtraKeys)
	return json.Marshal(out)
}

// loadVaultFields fills the vault fields from Extra.
func loadVaultFields(p *ApplicantProfile) {
	var extra map[string]json.RawMessage
	if len(p.Extra) > 0 {
		_ = json.Unmarshal(p.Extra, &extra)
	}
	for key, dst := range map[string]any{
		"firstName": &p.FirstName, "lastName": &p.LastName, "preferredName": &p.PreferredName,
		"noticePeriod": &p.NoticePeriod, "languages": &p.Languages, "certifications": &p.Certifications,
	} {
		if raw, ok := extra[key]; ok {
			_ = json.Unmarshal(raw, dst)
		}
	}
	if p.Languages == nil {
		p.Languages = []ProfileLanguage{}
	}
	if p.Certifications == nil {
		p.Certifications = []ProfileCertification{}
	}
}

func withoutExtraKeys(raw json.RawMessage, keys []string) json.RawMessage {
	var extra map[string]json.RawMessage
	if len(bytes.TrimSpace(raw)) == 0 || json.Unmarshal(raw, &extra) != nil || extra == nil {
		return raw
	}
	changed := false
	for _, key := range keys {
		if _, ok := extra[key]; ok {
			delete(extra, key)
			changed = true
		}
	}
	if !changed {
		return raw
	}
	encoded, err := json.Marshal(extra)
	if err != nil {
		return raw
	}
	return encoded
}

// normalizeVaultFields trims and bounds the vault fields of a profile write.
func normalizeVaultFields(p *ApplicantProfile) string {
	p.FirstName = clampLen(strings.TrimSpace(p.FirstName), maxShortFieldLen)
	p.LastName = clampLen(strings.TrimSpace(p.LastName), maxShortFieldLen)
	p.PreferredName = clampLen(strings.TrimSpace(p.PreferredName), maxShortFieldLen)
	p.NoticePeriod = clampLen(strings.TrimSpace(p.NoticePeriod), maxVaultItemLen)
	languages := make([]ProfileLanguage, 0, len(p.Languages))
	for _, l := range p.Languages {
		l.Language = clampLen(strings.TrimSpace(l.Language), maxVaultItemLen)
		l.Proficiency = clampLen(strings.TrimSpace(l.Proficiency), maxVaultItemLen)
		if l.Language != "" && len(languages) < maxVaultLanguages {
			languages = append(languages, l)
		}
	}
	certifications := make([]ProfileCertification, 0, len(p.Certifications))
	for _, c := range p.Certifications {
		c.Name = clampLen(strings.TrimSpace(c.Name), maxVaultItemLen)
		c.Issuer = clampLen(strings.TrimSpace(c.Issuer), maxVaultItemLen)
		c.Year = vaultYear(strings.TrimSpace(string(c.Year)))
		if c.Year != "" && !vaultYearPattern.MatchString(string(c.Year)) {
			return "Enter a certification year like 2021."
		}
		if c.Name != "" && len(certifications) < maxVaultCertifications {
			certifications = append(certifications, c)
		}
	}
	p.Languages, p.Certifications = languages, certifications
	return ""
}

// keepVaultExtra puts the stored vault keys back into a write's extra, so a
// client's stale copy of extra never changes them.
func keepVaultExtra(body, stored *ApplicantProfile) {
	var storedExtra, extra map[string]json.RawMessage
	if stored != nil && len(stored.Extra) > 0 {
		_ = json.Unmarshal(stored.Extra, &storedExtra)
	}
	if len(body.Extra) == 0 || json.Unmarshal(body.Extra, &extra) != nil || extra == nil {
		return
	}
	for _, key := range vaultExtraKeys {
		if value, ok := storedExtra[key]; ok {
			extra[key] = value
		} else {
			delete(extra, key)
		}
	}
	if encoded, err := json.Marshal(extra); err == nil {
		body.Extra = encoded
	}
}

// storeVaultFields writes the vault fields named in fields into Extra; an
// empty value removes its key.
func storeVaultFields(p *ApplicantProfile, fields []string) {
	values := map[string]any{
		"firstName": p.FirstName, "lastName": p.LastName, "preferredName": p.PreferredName,
		"noticePeriod": p.NoticePeriod, "languages": p.Languages, "certifications": p.Certifications,
	}
	var extra map[string]json.RawMessage
	if len(p.Extra) > 0 {
		_ = json.Unmarshal(p.Extra, &extra)
	}
	if extra == nil {
		extra = map[string]json.RawMessage{}
	}
	changed := false
	for _, key := range vaultExtraKeys {
		if !slices.Contains(fields, key) {
			continue
		}
		changed = true
		encoded, err := json.Marshal(values[key])
		if err != nil || string(encoded) == `""` || string(encoded) == "[]" || string(encoded) == "null" {
			delete(extra, key)
			continue
		}
		extra[key] = encoded
	}
	if !changed {
		return
	}
	if encoded, err := json.Marshal(extra); err == nil {
		p.Extra = encoded
	}
}

// extensionVaultProfile is the bootstrap profile: the stored profile with its
// vault fields, names split from fullName when none are stored, and work
// history and education from the active résumé.
func (h *Handler) extensionVaultProfile(ctx context.Context, profileID string, profile ApplicantProfile) map[string]json.RawMessage {
	loadVaultFields(&profile)
	if profile.FirstName == "" && profile.LastName == "" {
		profile.FirstName, profile.LastName = splitName(profile.FullName)
	}
	encoded, _ := json.Marshal(profile)
	out := map[string]json.RawMessage{}
	_ = json.Unmarshal(encoded, &out)
	work, education := h.activeResumeHistory(ctx, profileID)
	out["workHistory"], _ = json.Marshal(work)
	out["education"], _ = json.Marshal(education)
	return out
}

func (h *Handler) activeResumeHistory(ctx context.Context, profileID string) ([]vaultWorkEntry, []vaultEducationEntry) {
	_, mapping, found, err := h.resolveExtensionResumeMapping(ctx, profileID, "", "")
	if err != nil || !found {
		return []vaultWorkEntry{}, []vaultEducationEntry{}
	}
	return resumeHistory(mapping, time.Now().UTC())
}

func resumeHistory(mapping json.RawMessage, now time.Time) ([]vaultWorkEntry, []vaultEducationEntry) {
	work, education := []vaultWorkEntry{}, []vaultEducationEntry{}
	var parsed parsedResumeShape
	if len(bytes.TrimSpace(mapping)) == 0 || json.Unmarshal(mapping, &parsed) != nil {
		return work, education
	}
	for _, e := range parsed.Experience {
		if len(work) == maxVaultResumeEntries {
			break
		}
		entry := vaultWorkEntry{
			Company:   clampLen(strings.TrimSpace(e.Company), maxVaultItemLen),
			Title:     clampLen(strings.TrimSpace(e.Role), maxVaultItemLen),
			Location:  clampLen(strings.TrimSpace(e.Location), maxVaultItemLen),
			StartDate: vaultMonth(e.Start, now, false),
			Current:   isCurrentEndDate(e.End),
		}
		if !entry.Current {
			entry.EndDate = vaultMonth(e.End, now, true)
		}
		bullets := make([]string, 0, len(e.Bullets))
		for _, b := range e.Bullets {
			if text := strings.TrimSpace(b.Text); text != "" {
				bullets = append(bullets, text)
			}
		}
		entry.Summary = clampLen(strings.Join(bullets, "\n"), maxVaultSummaryLen)
		if entry.Company != "" || entry.Title != "" {
			work = append(work, entry)
		}
	}
	for _, e := range parsed.Education {
		if len(education) == maxVaultResumeEntries {
			break
		}
		degree, field := splitDegree(e.Degree)
		entry := vaultEducationEntry{
			School:    clampLen(strings.TrimSpace(e.School), maxVaultItemLen),
			Degree:    clampLen(degree, maxVaultItemLen),
			Field:     clampLen(field, maxVaultItemLen),
			StartDate: vaultMonth(e.Start, now, false),
		}
		if !isCurrentEndDate(e.End) {
			entry.EndDate = vaultMonth(e.End, now, true)
		}
		if entry.School != "" || entry.Degree != "" {
			education = append(education, entry)
		}
	}
	return work, education
}

func vaultMonth(raw string, now time.Time, isEnd bool) string {
	at, ok := parseResumeDate(raw, now, isEnd)
	if !ok || at.Year() < 1900 || at.Year() > 2100 {
		return ""
	}
	return strconv.Itoa(at.Year()) + "-" + at.Format("01")
}

// splitDegree reads "BSc in Computer Science" or "Bachelor of Science,
// Computer Science" as a degree and its field.
func splitDegree(raw string) (string, string) {
	raw = strings.TrimSpace(raw)
	low := strings.ToLower(raw)
	if i := strings.Index(low, " in "); i > 0 {
		return strings.TrimSpace(raw[:i]), strings.TrimSpace(raw[i+4:])
	}
	if degree, field, ok := strings.Cut(raw, ","); ok && strings.TrimSpace(field) != "" {
		return strings.TrimSpace(degree), strings.TrimSpace(field)
	}
	return raw, ""
}
