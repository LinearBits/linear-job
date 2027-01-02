package jobs

import (
	"context"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/access"
)

// WarmPathOpportunity links an active application to one or more CRM contacts
// at the same employer with a warmth score and tailored referral pitch.
type WarmPathOpportunity struct {
	ApplicationID    string             `json:"applicationId"`
	JobTitle         string             `json:"jobTitle"`
	JobCompany       string             `json:"jobCompany"`
	Status           string             `json:"status"`
	WarmthScore      int                `json:"warmthScore"` // 0..100
	WarmthTier       string             `json:"warmthTier"`  // "hot" | "warm" | "cool"
	BestContact      WarmContactMatch   `json:"bestContact"`
	MatchingContacts []WarmContactMatch `json:"matchingContacts"`
	SuggestedPitch   string             `json:"suggestedPitch"`
}

// WarmPathsResponse is returned by GET /api/jobs/network/warm-paths.
type WarmPathsResponse struct {
	GeneratedAt        time.Time             `json:"generatedAt"`
	ActiveApplications int                   `json:"activeApplications"`
	CoveredApps        int                   `json:"coveredApplications"`
	CoveragePct        int                   `json:"coveragePct"`
	Opportunities      []WarmPathOpportunity `json:"opportunities"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "network-warm-paths",
		Group:       "network",
		Description: "Cross-matches active applications with Network CRM contacts, scoring relationship warmth and drafting referral asks.",
		Workspace:   "pipeline",
		Endpoints:   []string{"GET /api/jobs/network/warm-paths"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/network/warm-paths", h.handleNetworkWarmPaths)
		},
		ToolsFn: func(_ context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
			return []mcp.Tool{
				{
					Scope:       scopeRead,
					Name:        "get_warm_paths",
					Title:       "Find warm referral paths for active applications",
					Description: "Matches active job applications against Network CRM contacts and returns scored warm intro opportunities.",
					InputSchema: mcp.Input(nil),
					Annotations: mcp.ReadOnly(),
					Run: func(ctx context.Context, _ map[string]any) (any, error) {
						return h.computeNetworkWarmPaths(ctx, p.ID)
					},
				},
			}
		},
	})
}

func (h *Handler) handleNetworkWarmPaths(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	resp, err := h.computeNetworkWarmPaths(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not compute warm paths")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, resp)
}

func (h *Handler) computeNetworkWarmPaths(ctx context.Context, profileID string) (WarmPathsResponse, error) {
	now := time.Now().UTC()
	var apps []Application
	var contacts []Contact
	if h.repo != nil {
		loadedApps, err := h.repo.ExportApplications(ctx, profileID, "", 300)
		if err != nil {
			return WarmPathsResponse{}, err
		}
		apps = loadedApps
	}
	if cs, ok := storeCapability[contactLister](h); ok {
		if loadedContacts, err := cs.ListContacts(ctx, profileID, "", ""); err == nil {
			contacts = loadedContacts
		}
	}
	return matchWarmPaths(apps, contacts, now), nil
}

func matchWarmPaths(apps []Application, contacts []Contact, now time.Time) WarmPathsResponse {
	contactsByCompany := map[string][]Contact{}
	for _, c := range contacts {
		key := normalizeEmployerKey(c.CompanyName)
		if key == "" {
			continue
		}
		contactsByCompany[key] = append(contactsByCompany[key], c)
	}

	activeApps := 0
	opps := []WarmPathOpportunity{}
	for _, app := range apps {
		switch app.Status {
		case "accepted", "rejected", "withdrawn", "no_response":
			continue
		}
		activeApps++
		key := normalizeEmployerKey(app.JobCompany)
		matched := contactsByCompany[key]
		if len(matched) == 0 {
			continue
		}

		bestScore := -1
		var bestContact Contact
		matches := make([]WarmContactMatch, 0, len(matched))
		for _, c := range matched {
			sc := contactWarmthScore(c, now)
			if sc > bestScore {
				bestScore = sc
				bestContact = c
			}
			matches = append(matches, WarmContactMatch{
				ContactID:    c.ID,
				FullName:     c.FullName,
				Role:         c.Role,
				Relationship: c.Relationship,
				Email:        c.Email,
				LinkedInURL:  c.LinkedInURL,
				LeadStatus:   c.LeadStatus,
			})
		}

		tier := "cool"
		if bestScore >= 75 {
			tier = "hot"
		} else if bestScore >= 50 {
			tier = "warm"
		}

		firstName := strings.Fields(strings.TrimSpace(bestContact.FullName))
		greeting := "Hi there"
		if len(firstName) > 0 {
			greeting = "Hi " + firstName[0]
		}
		pitch := fmt.Sprintf(
			"%s — hope you're doing well! I noticed %s is hiring for a %s role and it looks like a strong match for my background. Would you be open to a quick 5-minute chat or pointing my application to the hiring team?",
			greeting, app.JobCompany, app.JobTitle,
		)

		opps = append(opps, WarmPathOpportunity{
			ApplicationID: app.ID,
			JobTitle:      app.JobTitle,
			JobCompany:    app.JobCompany,
			Status:        app.Status,
			WarmthScore:   bestScore,
			WarmthTier:    tier,
			BestContact: WarmContactMatch{
				ContactID:    bestContact.ID,
				FullName:     bestContact.FullName,
				Role:         bestContact.Role,
				Relationship: bestContact.Relationship,
				Email:        bestContact.Email,
				LinkedInURL:  bestContact.LinkedInURL,
				LeadStatus:   bestContact.LeadStatus,
			},
			MatchingContacts: matches,
			SuggestedPitch:   pitch,
		})
	}

	sort.SliceStable(opps, func(i, j int) bool {
		if opps[i].WarmthScore != opps[j].WarmthScore {
			return opps[i].WarmthScore > opps[j].WarmthScore
		}
		return opps[i].JobCompany < opps[j].JobCompany
	})

	coverage := 0
	if activeApps > 0 {
		coverage = (len(opps) * 100) / activeApps
	}
	return WarmPathsResponse{
		GeneratedAt:        now,
		ActiveApplications: activeApps,
		CoveredApps:        len(opps),
		CoveragePct:        coverage,
		Opportunities:      opps,
	}
}

func contactWarmthScore(c Contact, now time.Time) int {
	score := 40
	switch strings.ToLower(strings.TrimSpace(c.Relationship)) {
	case "hiring_manager", "founder":
		score += 35
	case "referral", "colleague", "friend":
		score += 30
	case "recruiter", "alum":
		score += 20
	case "staffing_agency":
		score += 15
	}
	if strings.TrimSpace(c.Email) != "" {
		score += 10
	}
	if strings.TrimSpace(c.LinkedInURL) != "" {
		score += 5
	}
	daysSinceUpdate := int(now.Sub(c.UpdatedAt).Hours() / 24.0)
	if daysSinceUpdate <= 14 {
		score += 10
	} else if daysSinceUpdate > 90 {
		score -= 10
	}
	return min(max(score, 0), 100)
}
