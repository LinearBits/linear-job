package jobs

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type creditSnapshot struct {
	balance   int
	reserved  int
	ledger    []CreditLedgerEntry
	ledgerErr error
}

// available is what the member can still spend: the balance less what open runs
// hold.
func (s creditSnapshot) available() int { return max(0, s.balance-s.reserved) }

// allHeld reports whether open AI Apply runs hold every credit left, which is
// not the same as having none.
func (s creditSnapshot) allHeld() bool { return s.balance > 0 && s.available() == 0 }

const creditsHeldMessage = "Your remaining application credits are held by open AI Apply runs"

type creditSnapshotReader interface {
	readCreditSnapshot(context.Context, string, pgtype.UUID, int) (creditSnapshot, error)
}

func (h *Handler) handleGetCredits(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var appID pgtype.UUID
	if applicationID := r.URL.Query().Get("applicationId"); applicationID != "" {
		var err error
		if appID, err = database.ParseUUID(applicationID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid applicationId")
			return
		}
	}
	allowance := h.monthlyApplyCredits(ctx, p)
	snapshot, err := h.loadCreditSnapshot(ctx, p, appID, allowance)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	out := creditsResponse(snapshot.balance, allowance, memberLedger(snapshot.ledger))
	out.Reserved = snapshot.reserved
	out.AvailableBalance = snapshot.available()
	if h.usesAIApplyTrial(ctx, p) {
		trial, err := h.trialCredits(ctx, p.ID, appID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "trial balance unavailable")
			return
		}
		out.AIApplyTrial = &trial
	}
	if snapshot.ledgerErr != nil {
		slog.WarnContext(ctx, "jobs: credit activity unavailable", "error", snapshot.ledgerErr)
		out.LedgerUnavailable = true
	}
	httputil.WriteJSON(w, http.StatusOK, out)
}

// availableCredits is what the member can still spend: the ledger balance
// less what queued runs hold, from the snapshot GET /api/jobs/credits shows,
// so preflight, the AI Apply overview and the MCP tool all agree with it.
func (h *Handler) availableCredits(ctx context.Context, p *profile.Profile) (int, error) {
	snapshot, err := h.profileCredits(ctx, p)
	return snapshot.available(), err
}

func (h *Handler) profileCredits(ctx context.Context, p *profile.Profile) (creditSnapshot, error) {
	if h.usesAIApplyTrial(ctx, p) {
		trial, err := h.trialCredits(ctx, p.ID, pgtype.UUID{})
		return creditSnapshot{balance: trial.Balance, reserved: trial.Reserved}, err
	}
	return h.loadCreditSnapshot(ctx, p, pgtype.UUID{}, h.monthlyApplyCredits(ctx, p))
}

func (h *Handler) loadCreditSnapshot(ctx context.Context, p *profile.Profile, appID pgtype.UUID, allowance int) (creditSnapshot, error) {
	if reader := h.storesView().creditSnapshotReader; reader != nil {
		if err := h.ensureMonthlyCredits(ctx, p, allowance); err != nil {
			return creditSnapshot{}, err
		}
		return reader.readCreditSnapshot(ctx, p.ID, appID, allowance)
	}
	balance, err := h.creditBalance(ctx, p, allowance)
	if err != nil {
		return creditSnapshot{}, err
	}
	ledger, ledgerErr := h.repo.ListCreditLedger(ctx, p.ID)
	return creditSnapshot{balance: balance, ledger: ledger, ledgerErr: ledgerErr}, nil
}

// memberCreditReasons are the ledger reasons a member may see as they are.
// Every other reason is an operator's free-text note from a manual
// correction, which is internal; the member sees it as a support adjustment.
var memberCreditReasons = map[string]bool{
	"monthly_grant":             true,
	"initial_grant":             true,
	"assisted_apply":            true,
	"email_apply":               true,
	"email_apply_refund":        true,
	"ai_apply":                  true,
	"ai_apply_trial_used":       true,
	"ai_apply_duplicate":        true,
	"ai_apply_duplicate_refund": true,
	"admin_grant":               true,
	"admin_grant_revoke":        true,
	"credit_debt":               true,
	"credit_debt_settled":       true,
}

// memberLedger is the ledger as GET /api/jobs/credits shows it to its owner:
// operator notes become "admin_adjustment" and reference ids (which can name
// the operator's account) are dropped. The admin console reads the raw rows.
func memberLedger(ledger []CreditLedgerEntry) []CreditLedgerEntry {
	out := make([]CreditLedgerEntry, 0, len(ledger))
	for _, entry := range ledger {
		if entry.Reason == "ai_apply_trial" {
			continue
		}
		entry.RefID = ""
		if !memberCreditReasons[entry.Reason] {
			entry.Reason = "admin_adjustment"
		}
		out = append(out, entry)
	}
	return out
}

// CreditsSummary is GET /api/jobs/credits: the Jobs apply-credit ledger, the
// only source of truth for credits. Unlimited accounts (a plan with no
// job_applies cap) carry a null MonthlyAllowance; their Balance is still the
// ledger balance but nothing is ever refused for it. Staff see their real
// monthly allowance like everyone else.
type CreditsSummary struct {
	AIApplyTrial      *aiApplyTrial       `json:"aiApplyTrial,omitempty"`
	Balance           int                 `json:"balance"`
	AvailableBalance  int                 `json:"availableBalance"`
	Reserved          int                 `json:"reserved"`
	Unlimited         bool                `json:"unlimited"`
	MonthlyAllowance  *int                `json:"monthlyAllowance"`
	Ledger            []CreditLedgerEntry `json:"ledger"`
	LedgerUnavailable bool                `json:"ledgerUnavailable,omitempty"`
}

func creditsResponse(balance, allowance int, ledger []CreditLedgerEntry) CreditsSummary {
	out := CreditsSummary{Balance: balance, Ledger: ledger}
	if allowance >= unlimitedApplyAllowance {
		out.Unlimited = true
		return out
	}
	out.MonthlyAllowance = &allowance
	return out
}

// unlimitedApplyAllowance is the allotment the entitlement engine grants for
// an uncapped job_applies meter.
const unlimitedApplyAllowance = 999999

func (h *Handler) handleListInbox(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	limit := 100
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = min(n, 100)
		}
	}
	offset := 0
	if v := r.URL.Query().Get("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			offset = n
		}
	}
	source := r.URL.Query().Get("source")
	if source != "" && source != "updates" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid inbox source")
		return
	}
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	if utf8.RuneCountInString(search) > 120 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "search is too long")
		return
	}
	page, err := h.repo.ListNotifications(r.Context(), p.ID, NotificationFilter{
		Limit: limit, Offset: offset, Search: search, UpdatesOnly: source == "updates",
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, page)
}

func (h *Handler) handleMarkInboxRead(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid id")
		return
	}
	updated, err := h.repo.MarkNotificationRead(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !updated {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (h *Handler) handleMarkAllInboxRead(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if err := h.repo.MarkAllNotificationsRead(r.Context(), p.ID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
