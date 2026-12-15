package jobs

import (
	"context"
	"regexp"
	"strings"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

// Why listApplyCandidates holds a job back from AI Apply: machine-readable
// codes the review deck shows on the card (reviewDeckCard.SkipReason).
const (
	applySkipCountry     = "not-authorized-country"
	applySkipSponsorship = "no-sponsorship"
	applySkipClearance   = "clearance-required"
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
	if code := ingest.CountryCodeFor(name); code != "" {
		return code
	}
	if code := ingest.CountryCodeFor(ingest.CountryNameForCode(name)); code != "" {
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
// (postingRequiresClearance). A candidate who left clearance blank is never
// held back on it.
func clearanceCandidate(job JobSummary, vault *ApplicantProfile) bool {
	if vault == nil || clearanceHeld(vault.SecurityClearance) != "no" {
		return false
	}
	titleClearance, _ := ingest.WorkAuthorizationRestrictions(job.Title)
	return titleClearance || clearanceOrCitizenshipDetails[job.SponsorshipDetails]
}

// postingRequiresClearance reads the clearance requirement from the title
// and description.
func postingRequiresClearance(title, description string) bool {
	clearance, _ := ingest.WorkAuthorizationRestrictions(title + "\n" + description)
	return clearance
}

// applySkipReason is why AI Apply must not apply to job for this candidate,
// or "" when it may. needsClearance is postingRequiresClearance for a
// clearanceCandidate job. Only what the vault states counts: a remote role
// with no country, or one open anywhere, passes, and so does every rule the
// candidate left blank.
func applySkipReason(job JobSummary, vault *ApplicantProfile, needsClearance bool) string {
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
	if needsClearance && clearanceCandidate(job, vault) {
		return applySkipClearance
	}
	if vault.NeedsSponsorship != nil && *vault.NeedsSponsorship && job.Sponsorship != nil && !*job.Sponsorship &&
		(jobCountry == "" || !listed[jobCountry]) {
		return applySkipSponsorship
	}
	return ""
}

// applySkipReasons maps each of jobs that AI Apply must skip to why. It
// reads the postings that may need a clearance.
func (h *Handler) applySkipReasons(ctx context.Context, profileID string, jobs []JobSummary) (map[string]string, error) {
	vault, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil || vault == nil {
		return nil, err
	}
	var check []string
	for _, job := range jobs {
		if clearanceCandidate(job, vault) {
			check = append(check, job.ID)
		}
	}
	needsClearance := make(map[string]bool, len(check))
	if len(check) > 0 {
		postings, err := h.listJobsForMatch(ctx, check, profileID)
		if err != nil {
			return nil, err
		}
		read := make(map[string]bool, len(postings))
		for _, posting := range postings {
			read[posting.ID] = true
			needsClearance[posting.ID] = postingRequiresClearance(posting.Title, posting.Description)
		}
		for _, id := range check {
			// A posting that cannot be read keeps the stored flag.
			needsClearance[id] = needsClearance[id] || !read[id]
		}
	}
	out := map[string]string{}
	for _, job := range jobs {
		if reason := applySkipReason(job, vault, needsClearance[job.ID]); reason != "" {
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
	return applySkipReason(job.JobSummary, vault, postingRequiresClearance(job.Title, job.Description)), nil
}
