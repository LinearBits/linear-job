package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	netmail "net/mail"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// MailLabels is the apply-inbox classifier's vocabulary, in display order.
var MailLabels = applymail.MailLabels

func knownMailLabel(label string) bool {
	for _, l := range MailLabels {
		if l == label {
			return true
		}
	}
	return false
}

const maxForwardNoteLen = 4000

func (h *Handler) mailThreadStore(w http.ResponseWriter, r *http.Request) (mailThreadStore, bool) {
	store := h.storesView().mailThreadStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
	}
	return store, ok
}

func (h *Handler) mailThreadAction(w http.ResponseWriter, r *http.Request) (string, string, mailThreadStore, bool) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return "", "", nil, false
	}
	store, ok := h.mailThreadStore(w, r)
	if !ok {
		return "", "", nil, false
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return "", "", nil, false
	}
	return p.ID, id, store, true
}

func writeThreadUpdate(w http.ResponseWriter, r *http.Request, updated bool, err error) {
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !updated {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleArchiveMailThread archives a thread, or with {"archived": false}
// moves it back to the inbox.
func (h *Handler) handleArchiveMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailThreadAction(w, r)
	if !ok {
		return
	}
	body := struct {
		Archived *bool `json:"archived"`
	}{}
	if !decodeOptionalJSONBody(w, r, &body) {
		return
	}
	archived := body.Archived == nil || *body.Archived
	updated, err := store.SetEmailThreadArchived(r.Context(), profileID, threadID, archived)
	writeThreadUpdate(w, r, updated, err)
}

func (h *Handler) handleDeleteMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailThreadAction(w, r)
	if !ok {
		return
	}
	updated, err := store.SetEmailThreadDeleted(r.Context(), profileID, threadID, true)
	writeThreadUpdate(w, r, updated, err)
}

func (h *Handler) handleRestoreMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailThreadAction(w, r)
	if !ok {
		return
	}
	updated, err := store.SetEmailThreadDeleted(r.Context(), profileID, threadID, false)
	writeThreadUpdate(w, r, updated, err)
}

// mailThreadTagStore is optional so handler fakes need not implement it.
type mailThreadTagStore interface {
	SetEmailThreadLabel(ctx context.Context, profileID, threadID, label string) (bool, error)
	EmailThreadLabel(ctx context.Context, profileID, threadID string) (string, string, error)
}

// handleLabelMailThread tags a thread with one of MailLabels, or with an
// empty label clears the tag so the classifier's category shows again.
func (h *Handler) handleLabelMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, _, ok := h.mailThreadAction(w, r)
	if !ok {
		return
	}
	store := h.storesView().mailThreadTagStore
	ok = store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	var body struct {
		Label string `json:"label"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	label := strings.ToLower(strings.TrimSpace(body.Label))
	if label != "" && !knownMailLabel(label) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown label")
		return
	}
	updated, err := store.SetEmailThreadLabel(r.Context(), profileID, threadID, label)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !updated {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread not found")
		return
	}
	effective, source, err := store.EmailThreadLabel(r.Context(), profileID, threadID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"label": effective, "labelSource": source})
}

// handleLinkMailThread attaches a thread to one of the candidate's
// applications; an empty applicationId detaches it.
func (h *Handler) handleLinkMailThread(w http.ResponseWriter, r *http.Request) {
	profileID, threadID, store, ok := h.mailThreadAction(w, r)
	if !ok {
		return
	}
	var body struct {
		ApplicationID string `json:"applicationId"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.ApplicationID = strings.TrimSpace(body.ApplicationID)
	if body.ApplicationID != "" {
		if _, err := database.ParseUUID(body.ApplicationID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
			return
		}
	}
	updated, err := store.LinkEmailThreadApplication(r.Context(), profileID, threadID, body.ApplicationID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !updated {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread or application not found")
		return
	}
	thread, err := h.repo.GetEmailThread(r.Context(), threadID, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if thread == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"thread": thread})
}

func forwardSubject(subject string) string {
	// An inbound subject can carry an encoded line break; the sender refuses
	// CR/LF in a header, so every forward of that thread would fail.
	subject = applymail.OneLineHeader(subject)
	lower := strings.ToLower(subject)
	if strings.HasPrefix(lower, "fwd:") || strings.HasPrefix(lower, "fw:") {
		return subject
	}
	if subject == "" {
		return "Fwd:"
	}
	return "Fwd: " + subject
}

func forwardBody(note string, msg *EmailMessage) string {
	var b strings.Builder
	if note = strings.TrimSpace(note); note != "" {
		b.WriteString(note)
		b.WriteString("\n\n")
	}
	b.WriteString("---------- Forwarded message ----------\n")
	b.WriteString("From: " + msg.FromAddress + "\n")
	b.WriteString("Date: " + msg.ReceivedAt.UTC().Format(time.RFC1123Z) + "\n")
	b.WriteString("Subject: " + msg.Subject + "\n")
	if len(msg.ToAddresses) > 0 {
		b.WriteString("To: " + strings.Join(msg.ToAddresses, ", ") + "\n")
	}
	b.WriteString("\n")
	b.WriteString(strings.TrimSpace(msg.BodyText))
	return b.String()
}

// handleForwardMailMessage forwards one message from the candidate's apply
// address, with an optional note, and records the copy on the thread.
func (h *Handler) handleForwardMailMessage(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.mailThreadStore(w, r)
	if !ok {
		return
	}
	messageID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || messageID <= 0 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid message id")
		return
	}
	var body struct {
		To   string `json:"to"`
		Note string `json:"note"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// Forwarding sends to the account's own sign-in email only, so the apply
	// address cannot relay mail to third parties.
	addr, err := netmail.ParseAddress(strings.TrimSpace(p.Email))
	if err != nil || addr.Address == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Add an email address to your account to forward mail to it.")
		return
	}
	if to := strings.TrimSpace(body.To); to != "" && !strings.EqualFold(to, addr.Address) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Mail forwards only to your account email.")
		return
	}
	note := strings.TrimSpace(body.Note)
	if tooLong(note, maxForwardNoteLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Keep the note to 4,000 characters or fewer.")
		return
	}
	if applymail.HasUnresolvedTemplateFields(note) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(note))
		return
	}
	if h.mail == nil || !h.mail.Available() {
		writeMailNotConfigured(w, r)
		return
	}
	original, err := store.GetEmailMessage(ctx, p.ID, messageID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if original == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "message not found")
		return
	}
	vault, err := h.careerInboxForSend(ctx, p.ID)
	if err != nil {
		writeApplyInboxErr(w, r, err, "query failed")
		return
	}
	if vault == nil || !vault.ApplyInboxEnabled || vault.ApplyInboxAddress == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "enable your apply inbox before forwarding")
		return
	}
	if !h.currentApplyInboxHealth(ctx, vault, p.Email).Active {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "apply inbox provider health is unavailable")
		return
	}
	mailSlot, ok := h.allowOutboundMail(w, r, ctx, p.ID)
	if !ok {
		return
	}
	subject := forwardSubject(original.Subject)
	text := forwardBody(note, original)
	result, err := h.mail.SendFrom(ctx, mail.SendParams{
		From:           vault.ApplyInboxAddress,
		To:             addr.Address,
		Subject:        subject,
		Text:           text,
		ReplyTo:        vault.ApplyInboxAddress,
		IdempotencyKey: outboundMailIdempotencyKey(p.ID, original.ThreadID, addr.Address, subject, text),
	})
	if err != nil {
		// Nothing went out: give back the send allowOutboundMail reserved.
		h.releaseOutboundMail(ctx, p.ID, mailSlot)
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "send failed")
		return
	}
	providerID := ""
	if result != nil {
		providerID = result.ProviderID
	}
	raw, _ := json.Marshal(map[string]any{"providerId": providerID, "to": addr.Address, "forwardOf": messageID})
	stored, err := h.repo.AppendEmailMessageToThread(context.WithoutCancel(ctx), original.ThreadID, p.ID, subject, "outbound", providerID,
		vault.ApplyInboxAddress, []string{addr.Address}, text, "", raw)
	if err != nil {
		// The mail is already out; failing the request would invite a resend.
		slog.WarnContext(r.Context(), "jobs: store forwarded message failed", "thread", original.ThreadID, "error", err)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"message": stored})
}

func (h *Handler) handleGetMailForwarding(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.mailThreadStore(w, r)
	if !ok {
		return
	}
	settings, err := store.GetMailForwardSettings(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"forwarding": settings, "labels": MailLabels})
}

func (h *Handler) handlePutMailForwarding(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.mailThreadStore(w, r)
	if !ok {
		return
	}
	var body MailForwardSettings
	if !decodeJSONBody(w, r, &body) {
		return
	}
	labels := make([]string, 0, len(body.Labels))
	for _, l := range body.Labels {
		l = strings.TrimSpace(l)
		if !knownMailLabel(l) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown category: "+l)
			return
		}
		if !containsFold(labels, l) {
			labels = append(labels, l)
		}
	}
	body.Labels = labels
	saved, err := store.PutMailForwardSettings(r.Context(), p.ID, body)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"forwarding": saved, "labels": MailLabels})
}

// mailFlagStore holds the star, snooze, unread, purge and bulk actions. It
// is optional so handler fakes need not implement it.
type mailFlagStore interface {
	SetEmailThreadStarred(ctx context.Context, profileID, threadID string, starred bool) (bool, error)
	SetEmailThreadSnoozed(ctx context.Context, profileID, threadID string, until *time.Time) (bool, error)
	MarkEmailThreadUnread(ctx context.Context, profileID, threadID string) (found bool, updated int, err error)
	PurgeEmailThread(ctx context.Context, profileID, threadID string) (bool, error)
	BulkUpdateEmailThreads(ctx context.Context, profileID string, ids []string, action, label string) (int, error)
}

// mailSummaryStore holds the folder counts and per-application summaries.
type mailSummaryStore interface {
	CountMailFolders(ctx context.Context, profileID string) (MailFolderCounts, error)
	SummarizeApplicationMail(ctx context.Context, profileID string, applicationIDs []string) ([]ApplicationMailSummary, error)
}

// mailSignatureStore holds the reply signature.
type mailSignatureStore interface {
	GetMailSignature(ctx context.Context, profileID string) (string, error)
	PutMailSignature(ctx context.Context, profileID, signature string) (string, error)
}

const (
	maxMailBulkIDs        = 200
	maxMailSummaryIDs     = 500
	maxMailSignatureRunes = 1000
	maxMailSnooze         = 366 * 24 * time.Hour
)
