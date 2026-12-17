package jobs

import (
	"context"
	"regexp"
	"slices"
	"strings"

	"github.com/LinearBits/linear-job/internal/jobparse"
	"github.com/LinearBits/linear-job/jobs/policyrules"
)

// Why listApplyCandidates holds a job back from AI Apply: machine-readable
// codes the review deck shows on the card (reviewDeckCard.SkipReason).
const (
	applySkipCountry     = "not-authorized-country"
	applySkipSponsorship = "no-sponsorship"
	applySkipClearance   = "clearance-required"
	// applySkipCitizenship: the posting is for citizens (or U.S. persons) of
	// a country the vault says the candidate is neither a citizen nor a
	// permanent resident of.
	applySkipCitizenship = "citizenship-required"
	// applySkipUnchecked: the rules could not be read, so nothing was queued.
	applySkipUnchecked = "eligibility-unchecked"
)

// remoteAnywhereRe is a remote location that names no single country.
var remoteAnywhereRe = regexp.MustCompile(`(?i)\b(?:anywhere|worldwide|world-wide|global(?:ly)?|international)\b`)

// The stored sponsorship details that come from clearance or citizenship
// text; they cannot tell the two apart without the posting.
var clearanceOrCitizenshipDetails = map[string]bool{"no_sponsorship_clearance": true, "clearance_or_citizenship": true}

var euCountryCodes = []string{"AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE",
	"IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"}

// countryKey is the ISO code for a country name, alias or code ("USA",
// "United States", "us" → "US"), or the folded name when it is none known.
func countryKey(raw string) string {
	name := strings.Join(strings.Fields(raw), " ")
	if name == "" {
		return ""
	}
	if code := jobparse.CountryCodeFor(name); code != "" {
		return code
	}
	if code := jobparse.CountryCodeFor(jobparse.CountryNameForCode(name)); code != "" {
		return code
	}
	return strings.ToLower(name)
}

// authorizedCountryKeys reads the candidate's "countries you can work in
// without sponsorship"; "EU" and "EEA" stand for their member states.
func authorizedCountryKeys(countries []string) map[string]bool {
	out := map[string]bool{}
	for _, raw := range countries {
		switch strings.ToLower(strings.TrimSpace(raw)) {
		case "eu", "e.u.", "european union":
			for _, code := range euCountryCodes {
				out[code] = true
			}
		case "eea", "european economic area":
			for _, code := range append(euCountryCodes, "IS", "LI", "NO") {
				out[code] = true
			}
		default:
			if key := countryKey(raw); key != "" {
				out[key] = true
			}
		}
	}
	return out
}

// clearanceCandidate reports whether a job may need a security clearance the
// candidate said they lack, so its posting is worth reading
// (postingRequirements). A candidate who left clearance blank is never
// held back on it.
func clearanceCandidate(job JobSummary, vault *ApplicantProfile) bool {
	if vault == nil || clearanceHeld(vault.SecurityClearance) != "no" {
		return false
	}
	titleClearance, _ := jobparse.WorkAuthorizationRestrictions(job.Title)
	return titleClearance || clearanceOrCitizenshipDetails[job.SponsorshipDetails]
}

// citizenshipCandidate reports whether a job may be for citizens only and
// the vault could rule the candidate out: it lists the countries they can
// work in without sponsorship, or says they need sponsorship.
func citizenshipCandidate(job JobSummary, vault *ApplicantProfile) bool {
	if vault == nil || (len(vault.AuthorizedCountries) == 0 && (vault.NeedsSponsorship == nil || !*vault.NeedsSponsorship)) {
		return false
	}
	_, titleCitizenship := jobparse.WorkAuthorizationRestrictions(job.Title)
	return titleCitizenship || clearanceOrCitizenshipDetails[job.SponsorshipDetails]
}

// postingNeeds is what a posting requires of the candidate.
type postingNeeds struct {
	clearance bool
	// citizenOf are the country keys whose citizenship (or U.S.-person
	// status) the posting requires.
	citizenOf []string
}

func (n postingNeeds) merge(other postingNeeds) postingNeeds {
	n.clearance = n.clearance || other.clearance
	for _, country := range other.citizenOf {
		if !slices.Contains(n.citizenOf, country) {
			n.citizenOf = append(n.citizenOf, country)
		}
	}
	return n
}

// storedRestrictions is what ingest read from a posting's full text
// (jobtrace_jobs.work_restrictions). A link-out posting keeps only an
// excerpt, so for it these stand beside what the excerpt says.
type storedRestrictions struct {
	linkOut bool
	codes   []string
}

// neededByCodes reads policyrules requirement codes; citizenship of no named
// country is the job's.
func neededByCodes(job JobSummary, codes []string) postingNeeds {
	var needs postingNeeds
	for _, code := range codes {
		if code == policyrules.RequirementClearance {
			needs.clearance = true
			continue
		}
		region, ok := strings.CutPrefix(code, policyrules.RequirementCitizenshipPrefix)
		if !ok {
			continue
		}
		country := policyrules.RegionCountryCode(region)
		if country == "" {
			country = countryKey(job.Country)
		}
		if country != "" {
			needs = needs.merge(postingNeeds{citizenOf: []string{country}})
		}
	}
	return needs
}

// postingRequirements reads the clearance and citizenship requirements from
// the title and description. For a link-out posting it adds what ingest
// stored from the full text; with nothing stored, a restricted posting counts
// as storedNeeds.
func postingRequirements(job JobSummary, title, description string, stored storedRestrictions) postingNeeds {
	needs := neededByCodes(job, policyrules.RequirementCodes(title+"\n"+description))
	switch {
	case !stored.linkOut:
	case len(stored.codes) > 0:
		needs = needs.merge(neededByCodes(job, stored.codes))
	case clearanceOrCitizenshipDetails[job.SponsorshipDetails]:
		needs = needs.merge(storedNeeds(job))
	}
	return needs
}

// unreadPostingNeeds stands in for a posting that could not be read: what
// ingest stored, or else storedNeeds.
func unreadPostingNeeds(job JobSummary, stored storedRestrictions) postingNeeds {
	if len(stored.codes) > 0 {
		return neededByCodes(job, stored.codes)
	}
	return storedNeeds(job)
}

// storedNeeds reads the stored clearance-or-citizenship flag alone: it counts
// as both, citizenship of the job's country.
func storedNeeds(job JobSummary) postingNeeds {
	needs := postingNeeds{clearance: true}
	if country := countryKey(job.Country); country != "" {
		needs.citizenOf = []string{country}
	}
	return needs
}

// jobRestrictionStore reads ingest's stored requirements by job id.
type jobRestrictionStore interface {
	JobWorkRestrictions(ctx context.Context, ids []string) (map[string]storedRestrictions, error)
}

// notCitizenOf reports whether the vault says the candidate is neither a
// citizen nor a permanent resident of country: it is missing from the
// countries they can work in without sponsorship, or they need sponsorship
// and do not list it. A matching nationality clears them.
func notCitizenOf(vault *ApplicantProfile, listed map[string]bool, country string) bool {
	if country == "" || listed[country] || (vault.Nationality != "" && countryKey(vault.Nationality) == country) {
		return false
	}
	return len(listed) > 0 || (vault.NeedsSponsorship != nil && *vault.NeedsSponsorship)
}

// applySkipReason is why AI Apply must not apply to job for this candidate,
// or "" when it may. needs is postingRequirements for a clearanceCandidate
// or citizenshipCandidate job. Only what the vault states counts: a remote
// role with no country, or one open anywhere, passes, and so does every rule
// the candidate left blank.
func applySkipReason(job JobSummary, vault *ApplicantProfile, needs postingNeeds) string {
	if vault == nil {
		return ""
	}
	jobCountry := countryKey(job.Country)
	listed := authorizedCountryKeys(vault.AuthorizedCountries)
	if jobWorkMode(job) == "remote" && jobCountry != "" && !remoteAnywhereRe.MatchString(job.Location) {
		allowed := listed
		if len(allowed) == 0 && vault.WorkAuthorized != nil && *vault.WorkAuthorized {
			// Authorized to work, with no countries listed: at home.
			allowed = authorizedCountryKeys([]string{vault.Country})
		}
		if len(allowed) > 0 && !allowed[jobCountry] {
			return applySkipCountry
		}
	}
	if needs.clearance && clearanceCandidate(job, vault) {
		return applySkipClearance
	}
	if citizenshipCandidate(job, vault) {
		for _, country := range needs.citizenOf {
			if notCitizenOf(vault, listed, country) {
				return applySkipCitizenship
			}
		}
	}
	if vault.NeedsSponsorship != nil && *vault.NeedsSponsorship && job.Sponsorship != nil && !*job.Sponsorship &&
		(jobCountry == "" || !listed[jobCountry]) {
		return applySkipSponsorship
	}
	return ""
}

// applySkipReasons maps each of jobs that AI Apply must skip to why. It
// reads the postings that may need a clearance or citizenship.
func (h *Handler) applySkipReasons(ctx context.Context, profileID string, jobs []JobSummary) (map[string]string, error) {
	vault, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil || vault == nil {
		return nil, err
	}
	var check []string
	for _, job := range jobs {
		if clearanceCandidate(job, vault) || citizenshipCandidate(job, vault) {
			check = append(check, job.ID)
		}
	}
	needs := make(map[string]postingNeeds, len(check))
	if len(check) > 0 {
		postings, err := h.listJobsForMatch(ctx, check, profileID)
		if err != nil {
			return nil, err
		}
		stored := map[string]storedRestrictions{}
		if store, ok := h.repo.(jobRestrictionStore); ok {
			if stored, err = store.JobWorkRestrictions(ctx, check); err != nil {
				return nil, err
			}
		}
		byID := make(map[string]JobSummary, len(jobs))
		for _, job := range jobs {
			byID[job.ID] = job
		}
		for _, posting := range postings {
			needs[posting.ID] = postingRequirements(byID[posting.ID], posting.Title, posting.Description, stored[posting.ID])
		}
		for _, id := range check {
			if _, read := needs[id]; !read {
				needs[id] = unreadPostingNeeds(byID[id], stored[id])
			}
		}
	}
	out := map[string]string{}
	for _, job := range jobs {
		if reason := applySkipReason(job, vault, needs[job.ID]); reason != "" {
			out[job.ID] = reason
		}
	}
	return out, nil
}

// applySkipReasonForJob is applySkipReasons for one catalog job.
func (h *Handler) applySkipReasonForJob(ctx context.Context, profileID, jobID string) (string, error) {
	job, err := h.repo.GetJob(ctx, jobID)
	if err != nil || job == nil {
		return "", err
	}
	vault, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil || vault == nil {
		return "", err
	}
	stored := storedRestrictions{linkOut: job.LinkOut, codes: job.WorkRestrictions}
	return applySkipReason(job.JobSummary, vault, postingRequirements(job.JobSummary, job.Title, job.Description, stored)), nil
}
