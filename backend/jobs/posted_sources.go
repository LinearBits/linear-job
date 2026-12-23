package jobs

import (
	"strings"
)

var directATSProviders = map[string]bool{
	"greenhouse":      true,
	"lever":           true,
	"ashby":           true,
	"workable":        true,
	"recruitee":       true,
	"smartrecruiters": true,
	"workday":         true,
	"rippling":        true,
	"gem":             true,
	"breezy":          true,
	"personio":        true,
	"bamboohr":        true,
	"eightfold":       true,
	"oraclehcm":       true,
	"amazon":          true,
	"atlassian":       true,
	"successfactors":  true,
	"pinpoint":        true,
	"teamtailor":      true,
	"dover":           true,
	"jazzhr":          true,
	"jobvite":         true,
	"comeet":          true,
	"icims":           true,
	"phenom":          true,
	"taleo":           true,
	"career_jsonld":   true,
	"manual":          true,
}

var sourceDisplayNames = map[string]string{
	"greenhouse":           "Greenhouse Direct",
	"lever":                "Lever Direct",
	"ashby":                "Ashby Direct",
	"workable":             "Workable Direct",
	"recruitee":            "Recruitee Direct",
	"smartrecruiters":      "SmartRecruiters Direct",
	"workday":              "Workday Direct",
	"rippling":             "Rippling Direct",
	"gem":                  "Gem Direct",
	"breezy":               "BreezyHR Direct",
	"personio":             "Personio Direct",
	"bamboohr":             "BambooHR Direct",
	"eightfold":            "Eightfold Direct",
	"oraclehcm":            "Oracle Cloud Direct",
	"amazon":               "Amazon Direct",
	"atlassian":            "Atlassian Direct",
	"successfactors":       "SAP SuccessFactors",
	"pinpoint":             "Pinpoint Direct",
	"teamtailor":           "Teamtailor Direct",
	"dover":                "Dover Direct",
	"jazzhr":               "JazzHR Direct",
	"jobvite":              "Jobvite Direct",
	"comeet":               "Comeet Direct",
	"icims":                "iCIMS Direct",
	"phenom":               "Phenom Direct",
	"taleo":                "Taleo Direct",
	"career_jsonld":        "Company Website",
	"manual":               "Direct Employer",
	"extension":            "Clipped via Extension",
	"serpapi":              "Google Jobs",
	"jsearch":              "Multi-Board Index",
	"linkedin":             "LinkedIn",
	"indeed":               "Indeed",
	"glassdoor":            "Glassdoor",
	"ziprecruiter":         "ZipRecruiter",
	"remoteok":             "RemoteOK",
	"himalayas":            "Himalayas",
	"weworkremotely":       "WeWorkRemotely",
	"remotive":             "Remotive",
	"workingnomads":        "Working Nomads",
	"usajobs":              "USAJobs",
	"simplify_newgrad":     "Simplify NewGrad",
	"simplify_internships": "Simplify Internships",
	"landingjobs":          "Landing.jobs",
	"jobicy":               "Jobicy",
	"arbeitnow":            "Arbeitnow",
	"adzuna":               "Adzuna",
	"jooble":               "Jooble",
	"reed":                 "Reed.co.uk",
	"findwork":             "Findwork",
	"builtin":              "Built In",
	"yc_jobs":              "YC Work at a Startup",
	"devitjobs":            "DevITjobs",
	"fourdayweek":          "4 Day Week",
	"levels_fyi":           "Levels.fyi",
	"otta":                 "Otta",
	"wellfound":            "Wellfound",
	"handshake":            "Handshake",
}

func sourceDisplayName(source string) string {
	s := strings.ToLower(strings.TrimSpace(source))
	if name, ok := sourceDisplayNames[s]; ok {
		return name
	}
	if s == "" {
		return "Company Board"
	}
	return strings.ToUpper(s[:1]) + s[1:]
}

func isDirectATS(source string) bool {
	return directATSProviders[strings.ToLower(strings.TrimSpace(source))]
}

// computeSalaryVerdict evaluates where a salary falls against market benchmark percentiles.
func computeSalaryVerdict(salary int, p25, median, p75 *int) string {
	if salary <= 0 || median == nil {
		return ""
	}
	if p75 != nil && salary >= *p75 {
		return "top_percentile"
	}
	if salary >= *median {
		return "above_median"
	}
	if p25 != nil && salary >= *p25 {
		return "at_market"
	}
	return "below_median"
}
