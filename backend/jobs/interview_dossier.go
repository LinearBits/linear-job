package jobs

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// InterviewDossier bundles every artifact a candidate needs on interview day
// into one unified, printable prep packet.
type InterviewDossier struct {
	GeneratedAt        time.Time              `json:"generatedAt"`
	Application        Application            `json:"application"`
	MatchedSkills      []string               `json:"matchedSkills"`
	GapSkills          []string               `json:"gapSkills"`
	PrepNotes          []InterviewPrepNoteDTO `json:"prepNotes"`
	ScheduledEvents    []InterviewEvent       `json:"scheduledEvents"`
	CompanyContacts    []Contact              `json:"companyContacts"`
	RecentMocks        []MockInterview        `json:"recentMocks"`
	QuestionsToAsk     []string               `json:"questionsToAsk"`
	PrepReadinessScore int                    `json:"prepReadinessScore"` // 0..100
	ChecklistSummary   string                 `json:"checklistSummary"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "interview-dossier",
		Group:       "interviews",
		Description: "Assembles a complete Interview Day Dossier combining role skills, prep notes, schedule, contacts, and mock history.",
		Workspace:   "pipeline",
		ModuleFlag:  jobcontract.FlagJobsInterviews,
		Endpoints:   []string{"GET /api/jobs/applications/{id}/dossier"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/applications/{id}/dossier", h.handleInterviewDossier)
		},
		ToolsFn: func(_ context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
			return []mcp.Tool{
				{
					Scope:       scopeRead,
					Name:        "get_interview_dossier",
					Title:       "Assemble Interview Day Dossier",
					Description: "Bundles application details, matched/gap skills, prep notes, scheduled events, CRM contacts, and questions to ask.",
					InputSchema: mcp.Input(mcp.Fields{
						"applicationId": mcp.Text("Tracked application UUID.", 36),
					}, "applicationId"),
					Annotations: mcp.ReadOnly(),
					Run: func(ctx context.Context, args map[string]any) (any, error) {
						id := argString(args, "applicationId")
						if _, err := database.ParseUUID(id); err != nil {
							return nil, mcpUserError{"Invalid applicationId."}
						}
						dossier, found, err := h.buildInterviewDossier(ctx, p.ID, id)
						if err != nil {
							return nil, err
						}
						if !found {
							return nil, mcpUserError{"Application not found."}
						}
						return dossier, nil
					},
				},
			}
		},
	})
}

func (h *Handler) handleInterviewDossier(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	id, ok := requirePathUUID(w, r, "id", "application id")
	if !ok {
		return
	}
	dossier, found, err := h.buildInterviewDossier(r.Context(), p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not assemble interview dossier")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "application not found")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, dossier)
}

func (h *Handler) buildInterviewDossier(ctx context.Context, profileID, appID string) (InterviewDossier, bool, error) {
	now := time.Now().UTC()
	app, err := h.repo.GetApplication(ctx, appID, profileID)
	if err != nil || app == nil {
		return InterviewDossier{}, false, err
	}

	dossier := InterviewDossier{
		GeneratedAt:     now,
		Application:     *app,
		MatchedSkills:   []string{},
		GapSkills:       []string{},
		PrepNotes:       []InterviewPrepNoteDTO{},
		ScheduledEvents: []InterviewEvent{},
		CompanyContacts: []Contact{},
		RecentMocks:     []MockInterview{},
	}

	desc := app.CapturedDescription
	if desc == "" && app.JobID != "" {
		if j, err := h.repo.GetJob(ctx, app.JobID); err == nil && j != nil {
			desc = j.Description
		}
	}
	if h.resumes != nil {
		rec := h.recommendResumesForJob(ctx, profileID, JobMatchData{
			ID: app.JobID, Title: app.JobTitle, CompanyName: app.JobCompany, Description: desc,
		})
		if len(rec.Recommendations) > 0 {
			dossier.MatchedSkills = nonNilSlice(rec.Recommendations[0].MatchedSkills)
			dossier.GapSkills = nonNilSlice(rec.Recommendations[0].MissingSkills)
		}
	}

	if prepStore, ok := h.offersPrepStore(); ok {
		if notes, err := prepStore.ListInterviewPrepNotes(ctx, profileID, app.ID); err == nil {
			dossier.PrepNotes = notes
		}
	}

	if events, err := h.repo.ListInterviewEvents(ctx, profileID, true); err == nil {
		for _, ev := range events {
			if strings.EqualFold(ev.ApplicationID, app.ID) {
				dossier.ScheduledEvents = append(dossier.ScheduledEvents, ev)
			}
		}
	}

	if cs, ok := storeCapability[contactLister](h); ok {
		if contacts, err := cs.ListContacts(ctx, profileID, "", ""); err == nil {
			targetKey := normalizeEmployerKey(app.JobCompany)
			for _, c := range contacts {
				if targetKey != "" && normalizeEmployerKey(c.CompanyName) == targetKey {
					dossier.CompanyContacts = append(dossier.CompanyContacts, c)
				}
			}
		}
	}

	if ms, ok := storeCapability[mockInterviewLister](h); ok {
		if mocks, err := ms.ListMockInterviews(ctx, profileID, 20); err == nil {
			targetKey := normalizeEmployerKey(app.JobCompany)
			for _, m := range mocks {
				if strings.EqualFold(m.ApplicationID, app.ID) || (targetKey != "" && normalizeEmployerKey(m.Company) == targetKey) {
					dossier.RecentMocks = append(dossier.RecentMocks, m)
					if len(dossier.RecentMocks) >= 5 {
						break
					}
				}
			}
		}
	}

	company := firstNonEmpty(app.JobCompany, "this team")
	role := firstNonEmpty(app.JobTitle, "this role")
	dossier.QuestionsToAsk = []string{
		fmt.Sprintf("What does a standout first 90 days look like for someone stepping into the %s role at %s?", role, company),
		"What is the highest-leverage technical or operational bottleneck the team wants solved in the next two quarters?",
		"How does the team balance shipping new product capabilities against reliability, debt, and observability?",
		"What are the remaining stages in the interview loop and the expected decision timeline?",
	}
	if len(dossier.GapSkills) > 0 {
		dossier.QuestionsToAsk = append(dossier.QuestionsToAsk,
			fmt.Sprintf("How heavily does the team rely on %s day-to-day versus adjacent tooling?", dossier.GapSkills[0]))
	}

	readiness := 35
	if len(dossier.PrepNotes) > 0 {
		readiness += 25
	}
	if len(dossier.RecentMocks) > 0 {
		readiness += 20
	}
	if len(dossier.CompanyContacts) > 0 {
		readiness += 10
	}
	if len(dossier.MatchedSkills) >= 3 {
		readiness += 10
	}
	dossier.PrepReadinessScore = min(100, readiness)
	dossier.ChecklistSummary = fmt.Sprintf("%d prep note%s · %d scheduled event%s · %d mock session%s · %d contact%s",
		len(dossier.PrepNotes), pluralSuffix(len(dossier.PrepNotes)),
		len(dossier.ScheduledEvents), pluralSuffix(len(dossier.ScheduledEvents)),
		len(dossier.RecentMocks), pluralSuffix(len(dossier.RecentMocks)),
		len(dossier.CompanyContacts), pluralSuffix(len(dossier.CompanyContacts)),
	)

	return dossier, true, nil
}
