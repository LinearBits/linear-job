package jobs

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
)

// MailSLAAlert flags a recruiter thread waiting on candidate or employer response.
type MailSLAAlert struct {
	ThreadID        string    `json:"threadId"`
	Subject         string    `json:"subject"`
	Counterpart     string    `json:"counterpart"`
	Label           string    `json:"label"`
	ApplicationID   string    `json:"applicationId,omitempty"`
	JobTitle        string    `json:"jobTitle,omitempty"`
	JobCompany      string    `json:"jobCompany,omitempty"`
	WaitingOn       string    `json:"waitingOn"` // "candidate" | "recruiter"
	HoursWaiting    int       `json:"hoursWaiting"`
	Urgency         string    `json:"urgency"` // "urgent" | "attention" | "normal"
	LastMessageAt   time.Time `json:"lastMessageAt"`
	SuggestedAction string    `json:"suggestedAction"`
}

// MailInboxInsights is returned by GET /api/jobs/mail/insights.
type MailInboxInsights struct {
	GeneratedAt        time.Time      `json:"generatedAt"`
	TotalThreads       int            `json:"totalThreads"`
	UnreadThreads      int            `json:"unreadThreads"`
	WaitingOnCandidate int            `json:"waitingOnCandidate"`
	WaitingOnRecruiter int            `json:"waitingOnRecruiter"`
	UrgentActionCount  int            `json:"urgentActionCount"`
	LabelBreakdown     map[string]int `json:"labelBreakdown"`
	ActionQueue        []MailSLAAlert `json:"actionQueue"`
}

func init() {
	RegisterFeatureModule(StaticFeatureModule{
		ID:          "mail-insights",
		Group:       "inbox",
		Description: "Tracks recruiter reply SLAs, candidate reply debt, urgent interview/offer mail, and label distribution.",
		Workspace:   "pipeline",
		ModuleFlag:  jobcontract.FlagJobsInbox,
		Endpoints:   []string{"GET /api/jobs/mail/insights"},
		Mount: func(h *Handler, mux access.Router) {
			mux.HandleFunc("GET /api/jobs/mail/insights", h.handleMailInsights)
		},
	})
}

func (h *Handler) handleMailInsights(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireMember(w, r)
	if !ok {
		return
	}
	insights, err := h.computeMailInsights(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not compute inbox insights")
		return
	}
	writeNoStoreJSON(w, http.StatusOK, insights)
}

func (h *Handler) computeMailInsights(ctx context.Context, profileID string) (MailInboxInsights, error) {
	now := time.Now().UTC()
	var threads []EmailThread
	if h.repo != nil {
		if lister := h.storesView().emailThreadLister; lister != nil {
			loaded, _, err := lister.ListEmailThreads(ctx, profileID, MailThreadFilter{Folder: "inbox"}, 100, 0)
			if err != nil {
				return MailInboxInsights{}, err
			}
			threads = loaded
		} else {
			loaded, _, err := h.repo.SearchEmailThreads(ctx, profileID, "", 100, 0)
			if err != nil {
				return MailInboxInsights{}, err
			}
			threads = loaded
		}
	}
	return summarizeMailInsights(threads, now), nil
}

func summarizeMailInsights(threads []EmailThread, now time.Time) MailInboxInsights {
	out := MailInboxInsights{
		GeneratedAt:    now,
		LabelBreakdown: map[string]int{},
		ActionQueue:    []MailSLAAlert{},
	}

	importantLabels := map[string]bool{
		"interview":              true,
		"offer":                  true,
		"assessment_invite":      true,
		"incomplete_application": true,
		"assessment":             true,
		"incomplete":             true,
		"recruiter":              true,
	}

	for _, th := range threads {
		if th.Deleted || th.Archived {
			continue
		}
		out.TotalThreads++
		label := strings.ToLower(strings.TrimSpace(th.Label))
		if label == "" {
			label = "other"
		}
		out.LabelBreakdown[label]++
		if th.UnreadCount > 0 {
			out.UnreadThreads++
		}

		hours := max(0, int(now.Sub(th.LastMessageAt).Hours()))
		if th.LastDirection == "inbound" {
			if importantLabels[label] || th.UnreadCount > 0 {
				out.WaitingOnCandidate++
				urgency := "normal"
				action := "Review and reply"
				switch {
				case label == "offer" || label == "interview":
					urgency = "urgent"
					action = "Reply promptly — " + label + " thread"
					out.UrgentActionCount++
				case label == "assessment_invite" || label == "assessment":
					urgency = "urgent"
					action = "Reply promptly — assessment invite thread"
					out.UrgentActionCount++
				case hours >= 24 && label == "recruiter":
					urgency = "attention"
					action = "Recruiter waiting >24h for reply"
				case label == "incomplete_application" || label == "incomplete":
					urgency = "urgent"
					action = "Finish incomplete application step"
					out.UrgentActionCount++
				}
				if urgency != "normal" || th.UnreadCount > 0 {
					out.ActionQueue = append(out.ActionQueue, MailSLAAlert{
						ThreadID:        th.ID,
						Subject:         th.Subject,
						Counterpart:     th.Counterpart,
						Label:           label,
						ApplicationID:   th.ApplicationID,
						JobTitle:        th.JobTitle,
						JobCompany:      th.JobCompany,
						WaitingOn:       "candidate",
						HoursWaiting:    hours,
						Urgency:         urgency,
						LastMessageAt:   th.LastMessageAt,
						SuggestedAction: action,
					})
				}
			}
		} else if th.LastDirection == "outbound" {
			out.WaitingOnRecruiter++
			if hours >= 96 && label != "rejection" {
				out.ActionQueue = append(out.ActionQueue, MailSLAAlert{
					ThreadID:        th.ID,
					Subject:         th.Subject,
					Counterpart:     th.Counterpart,
					Label:           label,
					ApplicationID:   th.ApplicationID,
					JobTitle:        th.JobTitle,
					JobCompany:      th.JobCompany,
					WaitingOn:       "recruiter",
					HoursWaiting:    hours,
					Urgency:         "attention",
					LastMessageAt:   th.LastMessageAt,
					SuggestedAction: "No reply in 4+ days — send brief bump",
				})
			}
		}
	}

	urgencyRank := func(u string) int {
		switch u {
		case "urgent":
			return 0
		case "attention":
			return 1
		default:
			return 2
		}
	}
	sort.SliceStable(out.ActionQueue, func(i, j int) bool {
		ri, rj := urgencyRank(out.ActionQueue[i].Urgency), urgencyRank(out.ActionQueue[j].Urgency)
		if ri != rj {
			return ri < rj
		}
		return out.ActionQueue[i].HoursWaiting > out.ActionQueue[j].HoursWaiting
	})
	if len(out.ActionQueue) > 20 {
		out.ActionQueue = out.ActionQueue[:20]
	}
	return out
}
