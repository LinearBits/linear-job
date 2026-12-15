package ingest

import (
	"context"
	"slices"
)

type boardFetch func(context.Context, string, string, string) ([]RawJob, bool, bool, string, string, error)

// A matched empty token rejects an invalid URL without falling through to other providers.
type boardParser func(boardURL) (ATSBoardRef, bool)

type boardProvider struct {
	name     string
	priority int
	parse    boardParser
	valid    func(string) bool
	fetch    boardFetch
}

var providersByName = map[string]boardProvider{}
var urlProviders []boardProvider

func init() {
	// Keep the console order independent of URL matching precedence.
	for _, p := range []boardProvider{
		{"greenhouse", 4, parseGreenhouseBoard, dottedBoardTokenRe.MatchString, fullBoard(FetchGreenhouse)},
		{"lever", 5, slugBoard(leverBoardRe), dottedBoardTokenRe.MatchString, fullBoard(FetchLever)},
		{"ashby", 6, slugBoard(ashbyBoardRe), dottedBoardTokenRe.MatchString, fullBoard(FetchAshby)},
		{"workable", 7, parseWorkableBoard, dottedBoardTokenRe.MatchString, fullBoard(FetchWorkable)},
		{"recruitee", 8, parseRecruiteeBoard, plainBoardTokenRe.MatchString, fullBoard(FetchRecruitee)},
		{"smartrecruiters", 9, pathBoard(smartRecruitersRe), dottedBoardTokenRe.MatchString, pagedBoard(FetchSmartRecruiters)},
		{"workday", 15, parseWorkdayBoard, workdayBoardTokenRe.MatchString, pagedBoard(FetchWorkday)},
		{"rippling", 10, pathBoard(ripplingBoardRe), dottedBoardTokenRe.MatchString, fullBoard(FetchRippling)},
		{"gem", 11, pathBoard(gemBoardRe), dottedBoardTokenRe.MatchString, fullBoard(FetchGem)},
		{"breezy", 12, hostBoard(breezyBoardRe), plainBoardTokenRe.MatchString, fullBoard(FetchBreezy)},
		{"personio", 13, hostBoard(personioBoardRe), plainBoardTokenRe.MatchString, fullBoard(FetchPersonio)},
		{"bamboohr", 14, hostBoard(bambooBoardRe), plainBoardTokenRe.MatchString, fullBoard(FetchBambooHR)},
		{"eightfold", 0, nil, validEightfoldToken, pagedBoard(FetchEightfold)},
		{"oraclehcm", 16, parseOracleBoard, oracleHCMBoardTokenRe.MatchString, pagedBoard(FetchOracleHCM)},
		{"amazon", 0, nil, func(t string) bool { return t == amazonBoardToken }, pagedBoard(FetchAmazon)},
		{"atlassian", 0, nil, func(t string) bool { return t == atlassianBoardToken }, pagedBoard(FetchAtlassian)},
		{"successfactors", 0, nil, validSuccessFactorsToken, pagedBoard(FetchSuccessFactors)},
		{"pinpoint", 17, hostBoard(pinpointBoardRe), plainBoardTokenRe.MatchString, fullBoard(FetchPinpoint)},
		{"teamtailor", 18, hostBoard(teamtailorBoardRe), plainBoardTokenRe.MatchString, fullBoard(FetchTeamtailor)},
		{"dover", 19, pathBoard(doverBoardRe), dottedBoardTokenRe.MatchString, fullBoard(FetchDover)},
		{"jazzhr", 20, hostBoard(jazzhrBoardRe), plainBoardTokenRe.MatchString, pagedBoard(fetchJazzHRListing)},
		{"jobvite", 21, pathBoard(jobviteBoardRe), plainBoardTokenRe.MatchString, fullBoard(FetchJobvite)},
		{"comeet", 22, parseComeetBoard, validComeetToken, fullBoard(FetchComeet)},
		{"icims", 23, parseICIMSBoard, validICIMSToken, sampledBoard(FetchICIMS)},
		{"phenom", 0, nil, validPhenomToken, sampledBoard(FetchPhenom)},
		{"taleo", 24, parseTaleoBoard, validTaleoToken, sampledBoard(FetchTaleo)},
		{"career_jsonld", 3, parseJobDivaBoard, validCareerJSONLDToken, fetchConditionalJSONLD},
		{"oorwin", 1, parseOorwinBoard, validOorwinToken, pagedBoard(FetchOorwin)},
		{"bullhorn", 2, parseBullhornBoard, validBullhornPortal, pagedBoard(FetchBullhorn)},
	} {
		ATSProviders = append(ATSProviders, p.name)
		providersByName[p.name] = p
		if p.parse != nil {
			urlProviders = append(urlProviders, p)
		}
	}
	slices.SortStableFunc(urlProviders, func(a, b boardProvider) int { return a.priority - b.priority })
}

type fetchJobs func(context.Context, string) ([]RawJob, error)

func fullBoard(fetch fetchJobs) boardFetch {
	return func(ctx context.Context, token, _, _ string) ([]RawJob, bool, bool, string, string, error) {
		jobs, err := fetch(ctx, token)
		return jobs, err == nil, false, "", "", err
	}
}

// A sampled listing must never close jobs that were absent from this poll.
func sampledBoard(fetch fetchJobs) boardFetch {
	return func(ctx context.Context, token, _, _ string) ([]RawJob, bool, bool, string, string, error) {
		jobs, err := fetch(ctx, token)
		return jobs, false, false, "", "", err
	}
}

func pagedBoard(fetch func(context.Context, string) ([]RawJob, bool, error)) boardFetch {
	return func(ctx context.Context, token, _, _ string) ([]RawJob, bool, bool, string, string, error) {
		jobs, complete, err := fetch(ctx, token)
		return jobs, complete, false, "", "", err
	}
}

func fetchConditionalJSONLD(ctx context.Context, token, etag, modified string) ([]RawJob, bool, bool, string, string, error) {
	res, err := FetchCareerJSONLDWithCache(ctx, token, etag, modified)
	return res.Jobs, false, res.NotModified, res.ETag, res.LastModified, err
}
