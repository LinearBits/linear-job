package jobs

import (
	"strconv"
	"strings"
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

func publicBoardCacheKey(f JobFilter) string {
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
