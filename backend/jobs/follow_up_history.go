package jobs

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// FollowUpHistoryItem records a completed follow-up, outreach log, email, call,
// or CRM contact touchpoint returned alongside due and upcoming follow-ups.
type FollowUpHistoryItem struct {
	ID             string     `json:"id"`
	TargetType     string     `json:"targetType"`
	ApplicationID  string     `json:"applicationId,omitempty"`
	ContactID      string     `json:"contactId,omitempty"`
	JobTitle       string     `json:"jobTitle"`
	Company        string     `json:"company"`
	Status         string     `json:"status,omitempty"`
	Kind           string     `json:"kind"`
	Channel        string     `json:"channel,omitempty"`
	Direction      string     `json:"direction,omitempty"`
	RecipientName  string     `json:"recipientName,omitempty"`
	RecipientEmail string     `json:"recipientEmail,omitempty"`
	LinkedInURL    string     `json:"linkedinUrl,omitempty"`
	ApplyURL       string     `json:"applyUrl,omitempty"`
	Note           string     `json:"note"`
	DueAt          *time.Time `json:"dueAt,omitempty"`
	OccurredAt     time.Time  `json:"occurredAt"`
	FollowUpAt     *time.Time `json:"followUpAt,omitempty"`
}

// FollowUpHistoryCounts summarizes the three buckets rendered by Pipeline › Follow-ups.
type FollowUpHistoryCounts struct {
	Due      int `json:"due"`
	Upcoming int `json:"upcoming"`
	History  int `json:"history"`
}

// FollowUpHistoryResponse is the unified follow-ups workspace payload used by
// Pipeline › Follow-ups and the Job Companion Track tab.
type FollowUpHistoryResponse struct {
	Due      []FollowUpQueueItem   `json:"due"`
	Upcoming []FollowUpQueueItem   `json:"upcoming"`
	History  []FollowUpHistoryItem `json:"history"`
	Counts   FollowUpHistoryCounts `json:"counts"`
}

func (h *Handler) handleListFollowUpHistory(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	h.writeFollowUpHistory(w, r, p.ID, p.DisplayName)
}

func (h *Handler) handleExtensionListFollowUpHistory(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.writeFollowUpHistory(w, r, profileID, "")
}

func parseFollowUpHistoryLimit(r *http.Request, fallback int) int {
	raw := strings.TrimSpace(r.URL.Query().Get("limit"))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n <= 0 {
		return fallback
	}
	if n > 250 {
		return 250
	}
	return n
}

func (h *Handler) writeFollowUpHistory(w http.ResponseWriter, r *http.Request, profileID, displayName string) {
	ctx := r.Context()
	if h.storesView().followUpQueueStore == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	histStore := h.storesView().followUpHistoryStore
	ok := histStore != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "follow-up history unavailable")
		return
	}

	limit := parseFollowUpHistoryLimit(r, 120)
	now := time.Now().UTC()
	horizon := now.Add(24 * time.Hour)
	senderName := h.resolveFollowUpSenderName(ctx, profileID, displayName)
	var (
		due         []FollowUpQueueItem
		history     []FollowUpHistoryItem
		appRows     []upcomingFollowUpAppRow
		contactRows []upcomingFollowUpContactRow
		dueErr, err error
	)
	inParallel(func() {
		due, dueErr = h.buildFollowUpQueueFrom(ctx, profileID, senderName)
	}, func() {
		if appRows, err = histStore.ListUpcomingFollowUpAppRows(ctx, profileID, now, horizon, limit); err != nil {
			return
		}
		if contactRows, err = histStore.ListUpcomingFollowUpContactRows(ctx, profileID, horizon, limit); err != nil {
			return
		}
		// Home shows only what is due and coming up, and says so.
		if r.URL.Query().Get("history") != "0" {
			history, err = histStore.ListFollowUpHistoryEvents(ctx, profileID, limit)
		}
	})
	if err := errors.Join(dueErr, err); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "follow-ups query failed")
		return
	}
	upcoming := buildUpcomingFollowUps(appRows, contactRows, senderName, now)

	if due == nil {
		due = []FollowUpQueueItem{}
	}
	if upcoming == nil {
		upcoming = []FollowUpQueueItem{}
	}
	if history == nil {
		history = []FollowUpHistoryItem{}
	}

	httputil.WriteJSON(w, http.StatusOK, FollowUpHistoryResponse{
		Due:      due,
		Upcoming: upcoming,
		History:  history,
		Counts: FollowUpHistoryCounts{
			Due:      len(due),
			Upcoming: len(upcoming),
			History:  len(history),
		},
	})
}

func (h *Handler) resolveFollowUpSenderName(ctx context.Context, profileID, displayName string) string {
	senderName := strings.TrimSpace(displayName)
	if h.repo != nil {
		if prof, err := h.repo.GetApplicantProfile(ctx, profileID); err == nil && prof != nil && strings.TrimSpace(prof.FullName) != "" {
			senderName = strings.TrimSpace(prof.FullName)
		}
	}
	return firstNonBlank(senderName, "Candidate")
}

func buildUpcomingFollowUps(
	appRows []upcomingFollowUpAppRow,
	contactRows []upcomingFollowUpContactRow,
	senderName string,
	now time.Time,
) []FollowUpQueueItem {
	signOff := firstNonBlank(senderName, "Candidate")
	out := make([]FollowUpQueueItem, 0, len(appRows)+len(contactRows))

	for _, row := range appRows {
		recipient := firstNonBlank(row.ContactEmail, row.CounterpartMail)
		recipientName := ""
		if row.ContactEmail != "" || recipient == "" {
			recipientName = strings.TrimSpace(row.ContactName)
		}
		greeting := "Hi team,"
		if recipientName != "" {
			greeting = fmt.Sprintf("Hi %s,", strings.Fields(recipientName)[0])
		}
		kind := firstNonBlank(row.Kind, "explicit_reminder")
		reason := firstNonBlank(row.NextAction, row.ReminderNote)
		if reason == "" {
			if row.IsSnoozed {
				reason = "Snoozed follow-up"
			} else {
				reason = "Scheduled follow-up"
			}
		}
		dueCopy := row.DueAt
		title := firstNonBlank(row.Title, "Application")
		company := row.Company
		subj := fmt.Sprintf("Following up — %s (%s)", title, company)
		if company == "" {
			subj = fmt.Sprintf("Following up — %s", title)
		}
		body := fmt.Sprintf(
			"%s\n\nI wanted to follow up regarding the %s role%s and check in on next steps or anything additional I can share.\n\nBest regards,\n%s",
			greeting,
			title,
			func() string {
				if company == "" {
					return ""
				}
				return " at " + company
			}(),
			signOff,
		)
		prio := 2
		if row.LeadPriority == "high" {
			prio = 1
		}
		out = append(out, FollowUpQueueItem{
			ID:             "upcoming:app:" + row.AppID,
			TargetType:     "application",
			ApplicationID:  row.AppID,
			ContactID:      row.ContactID,
			JobTitle:       row.Title,
			Company:        row.Company,
			Status:         row.Status,
			CadenceKind:    kind,
			Priority:       prio,
			DaysWaiting:    max(0, int(row.DueAt.Sub(now).Hours()/24.0)),
			Reason:         reason,
			RecipientEmail: recipient,
			RecipientName:  recipientName,
			LinkedInURL:    row.ContactLinkedIn,
			ApplyURL:       row.ApplyURL,
			EmploymentType: row.EmploymentType,
			ContractType:   row.ContractType,
			LeadPriority:   row.LeadPriority,
			LeadSource:     row.LeadSource,
			NextAction:     row.NextAction,
			ThreadID:       row.ThreadID,
			SuggestedSubj:  subj,
			SuggestedBody:  body,
			DueAt:          &dueCopy,
		})
	}

	for _, c := range contactRows {
		dueCopy := c.DueAt
		first := strings.TrimSpace(c.FullName)
		if parts := strings.Fields(first); len(parts) > 0 {
			first = parts[0]
		}
		greeting := "Hi,"
		if first != "" {
			greeting = fmt.Sprintf("Hi %s,", first)
		}
		jobTitle := firstNonBlank(c.AppTitle, c.Role, "Opportunity")
		company := c.CompanyName
		reason := firstNonBlank(c.Summary, fmt.Sprintf("Scheduled %s check-in", firstNonBlank(c.Relationship, "contact")))
		subj := fmt.Sprintf("Following up — %s", firstNonBlank(company, jobTitle))
		body := fmt.Sprintf(
			"%s\n\nWanted to circle back%s and see if there are any updates on your side. Happy to share anything helpful.\n\nBest regards,\n%s",
			greeting,
			func() string {
				if company == "" {
					return ""
				}
				return " about " + company
			}(),
			signOff,
		)
		out = append(out, FollowUpQueueItem{
			ID:             "upcoming:contact:" + c.ContactID,
			TargetType:     "contact",
			ApplicationID:  c.ApplicationID,
			ContactID:      c.ContactID,
			JobTitle:       jobTitle,
			Company:        company,
			Status:         firstNonBlank(c.AppStatus, c.LeadStatus, "contact"),
			CadenceKind:    "contact_follow_up",
			Priority:       2,
			DaysWaiting:    max(0, int(c.DueAt.Sub(now).Hours()/24.0)),
			Reason:         reason,
			RecipientEmail: c.Email,
			RecipientName:  c.FullName,
			LinkedInURL:    c.LinkedInURL,
			SuggestedSubj:  subj,
			SuggestedBody:  body,
			DueAt:          &dueCopy,
		})
	}

	slices.SortFunc(out, func(a, b FollowUpQueueItem) int {
		if a.DueAt == nil && b.DueAt == nil {
			return strings.Compare(a.ID, b.ID)
		}
		if a.DueAt == nil {
			return 1
		}
		if b.DueAt == nil {
			return -1
		}
		return a.DueAt.Compare(*b.DueAt)
	})
	return out
}
