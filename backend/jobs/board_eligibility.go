package jobs

import (
	"context"
	"log/slog"
	"slices"
	"sort"
	"strings"

	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/LinearBits/linear-job/jobs/policyrules"
)

// sponsorshipNotFalse is the Sponsorship filter that hides roles known not to
// sponsor ("hide won't-sponsor"), keeping sponsoring and unknown ones.
const sponsorshipNotFalse = "not_false"

// sponsorshipAny is an explicit "any sponsorship" that turns the vault's
// sponsorship default off.
const sponsorshipAny = "any"

// sponsorshipValue is the Sponsorship filter a stored value asks for: "any"
// filters nothing.
func sponsorshipValue(stored string) string {
	if stored == sponsorshipAny {
		return ""
	}
	return stored
}

// vaultEligibility is the "Only roles I'm eligible for" filter the applicant
// vault implies. It mirrors applySkipReason: only what the vault states
// counts, and a no-sponsorship role in a country the candidate lists as
// authorized stays.
type vaultEligibility struct {
	Sponsorship      string
	OKCountries      []string
	ExcludeClearance bool
	// ExcludeCitizenship hides citizens-only roles of other countries; see
	// boardFilterExtras for CitizenshipBarred and CitizenOf.
	ExcludeCitizenship bool
	CitizenshipBarred  []string
	CitizenOf          []string
}

func (v vaultEligibility) available() bool {
	return v.Sponsorship != "" || v.ExcludeClearance || v.ExcludeCitizenship
}

// vaultCitizenships is how the vault rules a candidate in or out of
// citizens-only roles (citizenship or U.S.-person status), shared by the
// board's eligibility filter and AI Apply's citizenship-required skip.
// citizenOf are the country keys (countryKey) the candidate is a citizen or
// permanent resident of: the countries they can work in without sponsorship,
// plus their nationality. known reports whether the vault says enough to
// rule them out anywhere else: it lists countries or says they need
// sponsorship. When it does not, no citizens-only role is held back.
func vaultCitizenships(vault *ApplicantProfile) (citizenOf map[string]bool, known bool) {
	if vault == nil {
		return nil, false
	}
	citizenOf = authorizedCountryKeys(vault.AuthorizedCountries)
	known = len(citizenOf) > 0 || (vault.NeedsSponsorship != nil && *vault.NeedsSponsorship)
	if key := countryKey(vault.Nationality); key != "" {
		citizenOf[key] = true
	}
	return citizenOf, known
}

// citizenshipFilter turns vaultCitizenships into the board's SQL filter:
// the work_restrictions codes of the policyrules citizenship regions whose
// country the candidate does not hold, and the stored country names they do
// hold, which decide "citizenship:any" (the job's own country).
func citizenshipFilter(vault *ApplicantProfile) (barred, citizenOf []string, ok bool) {
	keys, known := vaultCitizenships(vault)
	if !known {
		return nil, nil, false
	}
	for _, rule := range policyrules.Citizenship {
		code := policyrules.RequirementCitizenshipPrefix + rule.Region
		country := policyrules.RegionCountryCode(rule.Region)
		if country != "" && !keys[country] && !slices.Contains(barred, code) {
			barred = append(barred, code)
		}
	}
	sort.Strings(barred)
	return barred, countryNamesForKeys(keys, append(slices.Clone(vault.AuthorizedCountries), vault.Nationality)), true
}

func eligibilityFromVault(vault *ApplicantProfile) vaultEligibility {
	var out vaultEligibility
	if vault == nil {
		return out
	}
	if vault.NeedsSponsorship != nil && *vault.NeedsSponsorship {
		out.Sponsorship = sponsorshipNotFalse
		out.OKCountries = authorizedCountryNames(vault.AuthorizedCountries)
	}
	out.ExcludeClearance = clearanceHeld(vault.SecurityClearance) == "no"
	out.CitizenshipBarred, out.CitizenOf, out.ExcludeCitizenship = citizenshipFilter(vault)
	return out
}

// authorizedCountryNames turns the vault's authorized countries into the
// country names jobtrace_jobs.country stores.
func authorizedCountryNames(countries []string) []string {
	return countryNamesForKeys(authorizedCountryKeys(countries), countries)
}

// countryNamesForKeys are the stored country names of country keys and of
// the raw vault values they came from.
func countryNamesForKeys(keys map[string]bool, countries []string) []string {
	seen := map[string]bool{}
	for key := range keys {
		if name := ingest.CountryNameForCode(key); name != "" {
			seen[name] = true
		}
	}
	for _, raw := range countries {
		if name := ingest.CountryNameForCode(ingest.CountryCodeFor(raw)); name != "" {
			seen[name] = true
		}
	}
	out := make([]string, 0, len(seen))
	for name := range seen {
		out = append(out, name)
	}
	sort.Strings(out)
	return out
}

// eligibilityChoice is what a request said about the eligibility filter:
// eligibleOnly on, off or unset (default: on when the vault allows it), plus
// any explicit sponsorship or excludeClearance value, which win.
type eligibilityChoice struct {
	EligibleOnly        *bool
	Sponsorship         string
	ExcludeClearance    *bool
	ExcludeCitizenship  *bool
	explicitSponsorship bool
}

func allCitizenshipBarredCodes() []string {
	var codes []string
	for _, rule := range policyrules.Citizenship {
		code := policyrules.RequirementCitizenshipPrefix + rule.Region
		if !slices.Contains(codes, code) {
			codes = append(codes, code)
		}
	}
	sort.Strings(codes)
	return codes
}

// applyEligibility sets f's eligibility filters from the choice and the vault
// and reports what the page applied.
func applyEligibility(f *JobFilter, choice eligibilityChoice, vault vaultEligibility) BoardEligibility {
	out := BoardEligibility{Available: vault.available(), VaultSponsorship: vault.Sponsorship, VaultExcludeClearance: vault.ExcludeClearance}
	useVault := vault.available() && (choice.EligibleOnly == nil || *choice.EligibleOnly)
	f.Sponsorship = choice.Sponsorship
	if !choice.explicitSponsorship && useVault && vault.Sponsorship != "" {
		f.Sponsorship = vault.Sponsorship
		f.SponsorshipOKCountries = vault.OKCountries
		out.FromVault = true
	}
	switch {
	case choice.ExcludeClearance != nil:
		f.ExcludeClearance = *choice.ExcludeClearance
	case useVault && vault.ExcludeClearance:
		f.ExcludeClearance = true
		out.FromVault = true
	}
	switch {
	case choice.ExcludeCitizenship != nil:
		f.ExcludeCitizenship = *choice.ExcludeCitizenship
		if f.ExcludeCitizenship {
			if len(vault.CitizenshipBarred) > 0 {
				f.CitizenshipBarred = vault.CitizenshipBarred
				f.CitizenOfCountries = vault.CitizenOf
			} else {
				f.CitizenshipBarred = allCitizenshipBarredCodes()
			}
		}
	case useVault && vault.ExcludeCitizenship:
		f.ExcludeCitizenship = true
		f.CitizenshipBarred = vault.CitizenshipBarred
		f.CitizenOfCountries = vault.CitizenOf
		out.FromVault = true
	}
	out.Sponsorship = f.Sponsorship
	out.ExcludeClearance = f.ExcludeClearance
	out.ExcludeCitizenship = f.ExcludeCitizenship
	out.Applied = f.Sponsorship == sponsorshipNotFalse || f.ExcludeClearance || f.ExcludeCitizenship
	return out
}

// eligibilityVaultStore reads the vault fields the eligibility filter uses.
// It is optional: a store without it leaves the board unfiltered.
type eligibilityVaultStore interface {
	VaultEligibility(ctx context.Context, profileID string) (vaultEligibility, error)
}

func (r *Repository) VaultEligibility(ctx context.Context, profileID string) (vaultEligibility, error) {
	vault, err := r.GetApplicantProfile(ctx, profileID)
	if err != nil {
		return vaultEligibility{}, err
	}
	return eligibilityFromVault(vault), nil
}

var _ eligibilityVaultStore = (*Repository)(nil)

// viewerEligibility loads the vault filter for a signed-in profile. A vault
// that cannot be read leaves the board unfiltered rather than failing it.
func (h *Handler) viewerEligibility(ctx context.Context, profileID string) vaultEligibility {
	store, ok := h.repo.(eligibilityVaultStore)
	if !ok || profileID == "" {
		return vaultEligibility{}
	}
	out, err := store.VaultEligibility(ctx, profileID)
	if err != nil {
		slog.Warn("jobs: applicant vault unavailable for board eligibility", "error", err)
		return vaultEligibility{}
	}
	return out
}

// parseEligibilityChoice reads eligibleOnly, sponsorship and excludeClearance.
func parseEligibilityChoice(eligibleOnly, sponsorship, excludeClearance string) (eligibilityChoice, string) {
	return parseEligibilityChoiceWithCitizenship(eligibleOnly, sponsorship, excludeClearance, "")
}

// parseEligibilityChoiceWithCitizenship reads eligibleOnly, sponsorship,
// excludeClearance and excludeCitizenship.
func parseEligibilityChoiceWithCitizenship(eligibleOnly, sponsorship, excludeClearance, excludeCitizenship string) (eligibilityChoice, string) {
	var choice eligibilityChoice
	switch strings.ToLower(strings.TrimSpace(eligibleOnly)) {
	case "":
	case "true", "1":
		on := true
		choice.EligibleOnly = &on
	case "false", "0":
		off := false
		choice.EligibleOnly = &off
	default:
		return choice, "invalid eligibleOnly"
	}
	switch sponsorship = strings.TrimSpace(sponsorship); sponsorship {
	case "":
	case "true", "false", sponsorshipNotFalse:
		choice.Sponsorship = sponsorship
		choice.explicitSponsorship = true
	case sponsorshipAny:
		choice.explicitSponsorship = true
	default:
		return choice, "invalid sponsorship"
	}
	switch strings.ToLower(strings.TrimSpace(excludeClearance)) {
	case "":
	case "true", "1":
		on := true
		choice.ExcludeClearance = &on
	case "false", "0":
		off := false
		choice.ExcludeClearance = &off
	default:
		return choice, "invalid excludeClearance"
	}
	switch strings.ToLower(strings.TrimSpace(excludeCitizenship)) {
	case "":
	case "true", "1":
		on := true
		choice.ExcludeCitizenship = &on
	case "false", "0":
		off := false
		choice.ExcludeCitizenship = &off
	default:
		return choice, "invalid excludeCitizenship"
	}
	return choice, ""
}

// savedSearchJobFilter is toJobFilter plus the owner's vault eligibility
// defaults, which apply unless the saved filter turned eligibleOnly off; a
// sponsorship value the filter states wins over the vault's.
func (h *Handler) savedSearchJobFilter(ctx context.Context, profileID string, filter savedFilter, resumeID string, matchFloor, limit int) JobFilter {
	jf := filter.toJobFilter(resumeID, matchFloor, limit)
	choice := eligibilityChoice{
		EligibleOnly:        filter.EligibleOnly,
		Sponsorship:         sponsorshipValue(filter.Sponsorship),
		ExcludeClearance:    filter.ExcludeClearance,
		ExcludeCitizenship:  filter.ExcludeCitizenship,
		explicitSponsorship: filter.Sponsorship != "",
	}
	var vault vaultEligibility
	if filter.EligibleOnly == nil || *filter.EligibleOnly {
		vault = h.viewerEligibility(ctx, profileID)
	}
	applyEligibility(&jf, choice, vault)
	return jf
}
