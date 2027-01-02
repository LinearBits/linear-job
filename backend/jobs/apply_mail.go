package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	netmail "net/mail"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobmail"
)

func (h *Handler) handleListMailThreads(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	limit, offset := mailPageParams(r)
	query := r.URL.Query()
	q := strings.TrimSpace(query.Get("q"))
	folder := strings.TrimSpace(query.Get("folder"))
	if folder == "" {
		folder = "inbox"
	}
	if !knownMailFolder(folder) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown folder")
		return
	}
	applicationID := strings.TrimSpace(query.Get("application"))
	if applicationID != "" {
		if _, err := database.ParseUUID(applicationID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
			return
		}
	}
	var threads []EmailThread
	var total int
	var err error
	if store := h.storesView().mailThreadStore; store != nil {
		filter := MailThreadFilter{
			Q: q, Folder: folder, Label: strings.TrimSpace(query.Get("label")),
			UnreadOnly:    query.Get("unread") == "1" || query.Get("unread") == "true",
			ApplicationID: applicationID,
			From:          strings.TrimSpace(query.Get("from")),
		}
		threads, total, err = store.ListEmailThreads(r.Context(), p.ID, filter, database.Int32Clamp(limit), database.Int32Clamp(offset))
	} else {
		threads, total, err = h.repo.SearchEmailThreads(r.Context(), p.ID, q, database.Int32Clamp(limit), database.Int32Clamp(offset))
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	unread, err := h.repo.CountEmailUnread(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"threads": threads,
		"total":   total,
		"limit":   limit,
		"offset":  offset,
		"unread":  unread,
	})
}

func (h *Handler) handleSearchMailMessages(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	limit, offset := mailPageParams(r)
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	label := strings.TrimSpace(r.URL.Query().Get("label"))
	var messages []EmailMessage
	var err error
	if store := h.storesView().mailThreadStore; store != nil {
		folder := ""
		switch r.URL.Query().Get("folder") {
		case "archived":
			folder = "archived"
		case "inbox":
			folder = "inbox"
		}
		messages, err = store.SearchEmailMessagesInFolder(r.Context(), p.ID, q, label, folder, database.Int32Clamp(limit), database.Int32Clamp(offset))
	} else {
		messages, err = h.repo.SearchEmailMessages(r.Context(), p.ID, q, label, database.Int32Clamp(limit), database.Int32Clamp(offset))
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"messages": messages,
		"limit":    limit,
		"offset":   offset,
	})
}

func (h *Handler) handleMarkMailThreadRead(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return
	}
	updated, err := h.repo.MarkEmailThreadRead(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "updated": updated})
}

func (h *Handler) handleMarkAllMailRead(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	updated, err := h.repo.MarkAllEmailMessagesRead(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"ok": true, "updated": updated})
}

// handleReplyMailThread answers a thread from the user's apply alias, so the
// conversation stays on the alias instead of exposing their real address.
func (h *Handler) handleReplyMailThread(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return
	}
	var body struct {
		Body string `json:"body"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	text := strings.TrimSpace(body.Body)
	if text == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "body required")
		return
	}
	if tooLong(text, maxCoverLetterLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "message is too long")
		return
	}
	if applymail.HasUnresolvedTemplateFields(text) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(text))
		return
	}
	if h.mail == nil || !h.mail.Available() {
		writeMailNotConfigured(w, r)
		return
	}
	thread, err := h.repo.GetEmailThread(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	// A thread in Trash is read-only until restored, as forward already is.
	if thread == nil || thread.Deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	candidates := []string{}
	if store := h.storesView().mailReplyTargetStore; store != nil {
		if found, terr := store.EmailThreadReplyTarget(ctx, p.ID, thread.ID); terr != nil {
			slog.WarnContext(r.Context(), "jobs: reply target lookup failed", "thread", thread.ID, "error", terr)
		} else {
			candidates = found
		}
	}
	replyTo := h.replyRecipient(append(candidates, thread.Counterpart)...)
	if replyTo == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "thread has no reply address")
		return
	}
	vault, err := h.careerInboxForSend(ctx, p.ID)
	if err != nil {
		writeApplyInboxErr(w, r, err, "query failed")
		return
	}
	if vault == nil || !vault.ApplyInboxEnabled || vault.ApplyInboxAddress == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "enable your apply inbox before replying")
		return
	}
	if !h.currentApplyInboxHealth(ctx, vault, p.Email).Active {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "apply inbox provider health is unavailable")
		return
	}
	if h.rejectSuppressedBounceRecipient(w, r, ctx, p.ID, replyTo) {
		return
	}
	mailSlot, ok := h.allowOutboundMail(w, r, ctx, p.ID)
	if !ok {
		return
	}
	subject := replySubject(thread.Subject)
	params := mail.SendParams{
		From:    applyFromHeader(vault),
		To:      replyTo,
		Subject: subject,
		HTML:    personalMailHTML(text),
		Text:    text,
		ReplyTo: vault.ApplyInboxAddress,
	}
	// Thread the reply under the employer's last message in their mail client.
	if store := h.storesView().mailReplyIDStore; store != nil {
		if ids, ierr := store.EmailThreadReplyIDs(ctx, p.ID, thread.ID); ierr != nil {
			slog.WarnContext(r.Context(), "jobs: reply message-ids lookup failed", "thread", thread.ID, "error", ierr)
		} else if len(ids) > 0 {
			params.InReplyTo, params.References = ids[len(ids)-1], ids
		}
	}
	// The parent is part of the key: the same short reply to a newer message
	// is a new send, and the provider refuses a reused key with other headers.
	params.IdempotencyKey = outboundMailIdempotencyKey(p.ID, thread.ID+"|"+params.InReplyTo, replyTo, subject, text)
	result, err := h.mail.SendFrom(ctx, params)
	if err != nil {
		h.releaseOutboundMail(ctx, p.ID, mailSlot)
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "send failed")
		return
	}
	providerID := ""
	if result != nil {
		providerID = result.ProviderID
	}
	raw, _ := json.Marshal(map[string]any{"providerId": providerID, "to": replyTo})
	// Append to this exact thread: the counterpart heuristic could land the
	// reply on a different thread sharing the same address.
	msg, err := h.repo.AppendEmailMessageToThread(context.WithoutCancel(ctx), thread.ID, p.ID, subject, "outbound", providerID, vault.ApplyInboxAddress, []string{replyTo}, text, "", raw)
	if err != nil {
		// The mail is already out; failing the request would invite a resend.
		slog.WarnContext(r.Context(), "jobs: store outbound reply failed", "thread", thread.ID, "error", err)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"message": msg})
}

// writeMailNotConfigured answers a send, reply or forward on a deployment
// with no mail provider. It is 501, the API's "feature is off here" status:
// nothing failed, and a 503 set off the client's backend-outage notice ("we're
// already working on it") for what is only a missing provider key.
func writeMailNotConfigured(w http.ResponseWriter, r *http.Request) {
	httputil.WriteErrForRequest(w, r, http.StatusNotImplemented, "", "mail not configured")
}

// mailReplyTargetStore is optional so handler fakes need not implement it.
type mailReplyTargetStore interface {
	EmailThreadReplyTarget(ctx context.Context, profileID, threadID string) ([]string, error)
}

// replyRecipient is the first candidate that is one valid address outside the
// apply domain, preferring a person over a no-reply mailbox.
func (h *Handler) replyRecipient(candidates ...string) string {
	var domains []string
	if h.mail != nil {
		domains = h.mail.InboundMailDomains()
	}
	valid := func(raw string) string {
		parsed, err := netmail.ParseAddress(strings.TrimSpace(raw))
		if err != nil || parsed.Address == "" {
			return ""
		}
		addr := strings.ToLower(parsed.Address)
		for _, domain := range domains {
			if domain != "" && strings.HasSuffix(addr, "@"+domain) {
				return ""
			}
		}
		return addr
	}
	fallback := ""
	for _, c := range candidates {
		addr := valid(c)
		if addr == "" {
			continue
		}
		if !IsNoReplyAddress(addr) {
			return addr
		}
		if fallback == "" {
			fallback = addr
		}
	}
	return fallback
}

// mailReplyIDStore is optional so handler fakes need not implement it.
type mailReplyIDStore interface {
	EmailThreadReplyIDs(ctx context.Context, profileID, threadID string) ([]string, error)
}

// handleSendMail composes and sends a new outbound email from the candidate's
// apply inbox address. It provisions the inbox if not already enabled, creates
// a new thread, and stores the outbound message.
func (h *Handler) handleSendMail(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		To            string  `json:"to"`
		Subject       string  `json:"subject"`
		Body          string  `json:"body"`
		JobID         *string `json:"jobId,omitempty"`
		ApplicationID *string `json:"applicationId,omitempty"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// Blank ids mean "not linked": a " " that passed the checks used to fail
	// only when the sent mail was stored, so it vanished and was never counted.
	body.ApplicationID, body.JobID = optionalID(body.ApplicationID), optionalID(body.JobID)
	toAddr := strings.TrimSpace(body.To)
	if toAddr == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "recipient email required")
		return
	}
	parsedTo, err := netmail.ParseAddress(toAddr)
	if err != nil || parsedTo.Address == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid recipient email address")
		return
	}
	toClean := strings.ToLower(strings.TrimSpace(parsedTo.Address))
	if h.isApplyInboxAddress(toClean) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "cannot send to an apply inbox address")
		return
	}

	subject := applymail.OneLineHeader(body.Subject)
	if subject == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "subject required")
		return
	}
	if applymail.HasUnresolvedTemplateFields(subject) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(subject))
		return
	}
	text := strings.TrimSpace(body.Body)
	if text == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "body required")
		return
	}
	if tooLong(text, maxCoverLetterLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "message is too long")
		return
	}
	if applymail.HasUnresolvedTemplateFields(text) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", applymail.UnfinishedTemplateMessage(text))
		return
	}
	if h.mail == nil || !h.mail.Available() {
		writeMailNotConfigured(w, r)
		return
	}

	// Validate the links before sending: a bad id used to fail only when the
	// already-sent mail was stored, so it vanished from the inbox and got resent.
	for _, ref := range []*string{body.ApplicationID, body.JobID} {
		if ref != nil && strings.TrimSpace(*ref) != "" {
			if _, err := database.ParseUUID(strings.TrimSpace(*ref)); err != nil {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid applicationId or jobId")
				return
			}
		}
	}
	if body.ApplicationID != nil && strings.TrimSpace(*body.ApplicationID) != "" {
		app, err := h.repo.GetApplication(ctx, strings.TrimSpace(*body.ApplicationID), p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if app == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
			return
		}
	}
	if body.JobID != nil {
		visible, err := h.jobVisibleTo(ctx, *body.JobID, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !visible {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "job not found")
			return
		}
	}

	vault, err := h.ensureApplyInbox(ctx, p.ID)
	if err != nil {
		writeApplyInboxErr(w, r, err, "failed to configure apply inbox")
		return
	}
	if !vault.ApplyInboxEnabled || vault.ApplyInboxAddress == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "enable your apply inbox before sending")
		return
	}
	// As reply and forward do: a new mail asks for replies at the apply
	// address, which would be lost while inbound delivery is down.
	if !h.currentApplyInboxHealth(ctx, &vault, p.Email).Active {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "apply inbox provider health is unavailable")
		return
	}
	if h.rejectSuppressedBounceRecipient(w, r, ctx, p.ID, toClean) {
		return
	}
	mailSlot, ok := h.allowOutboundMail(w, r, ctx, p.ID)
	if !ok {
		return
	}

	result, err := h.mail.SendFrom(ctx, mail.SendParams{
		From:           applyFromHeader(&vault),
		To:             toClean,
		Subject:        subject,
		HTML:           personalMailHTML(text),
		Text:           text,
		ReplyTo:        vault.ApplyInboxAddress,
		IdempotencyKey: outboundMailIdempotencyKey(p.ID, "compose", toClean, subject, text),
	})
	if err != nil {
		h.releaseOutboundMail(ctx, p.ID, mailSlot)
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "send failed")
		return
	}
	providerID := ""
	if result != nil {
		providerID = result.ProviderID
	}
	raw, _ := json.Marshal(map[string]any{"providerId": providerID, "to": toClean})

	thread, msg, err := h.repo.AppendEmailMessage(
		context.WithoutCancel(ctx),
		p.ID,
		body.ApplicationID,
		body.JobID,
		toClean,
		subject,
		"outbound",
		providerID,
		vault.ApplyInboxAddress,
		[]string{toClean},
		text,
		"",
		raw,
	)
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: store outbound composed mail failed", "error", err)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"thread": thread, "message": msg})
}

// personalMailHTML renders the candidate's own words as a plain letter. A
// reply or new mail goes to an employer as mail from the candidate, so it
// carries no LinearBits shell, heading or service-message footer.
func personalMailHTML(text string) string {
	return jobmail.CandidateLetterHTML(text)
}

// applyFromHeader is the apply alias with the candidate's name, so mail reads
// as from them rather than from a generated address.
func applyFromHeader(vault *ApplicantProfile) string {
	if name := strings.TrimSpace(vault.FullName); name != "" {
		// netmail quotes/encodes the display name so it can't inject header syntax.
		return (&netmail.Address{Name: name, Address: vault.ApplyInboxAddress}).String()
	}
	return vault.ApplyInboxAddress
}

// outboundMailDailyCap bounds mail one account can send from its apply inbox.
// Without it the compose endpoint was an open relay on the platform's domain.
const outboundMailDailyCap = 60

type outboundMailCounter interface {
	CountOutboundMailSince(ctx context.Context, profileID string, since time.Time) (int, error)
}

// emailApplyBadRequestMessage keeps a short message of our own (they carry no
// colon) and replaces anything wrapped with a generic one.
func emailApplyBadRequestMessage(detail string) string {
	if detail != "" && len(detail) <= 160 && !strings.Contains(detail, ":") {
		return detail
	}
	return "email apply could not start; check your apply inbox and application kit"
}

// optionalID trims an optional id and treats a blank one as absent.
func optionalID(ref *string) *string {
	if ref == nil {
		return nil
	}
	v := strings.TrimSpace(*ref)
	if v == "" {
		return nil
	}
	return &v
}

// usageOutboundMail meters mail sent from the apply address in the usage
// ledger, so the cap holds for parallel requests and for sends whose copy
// failed to store.
var usageOutboundMail = usageLimit{"outbound_mail", outboundMailDailyCap, "emails from your apply address"}

// allowOutboundMail takes one send from today's cap, or writes 429. A request
// that then fails to send gives it back with releaseOutboundMail.
func (h *Handler) allowOutboundMail(w http.ResponseWriter, r *http.Request, ctx context.Context, profileID string) (usageSlot, bool) {
	if h.storesView().usageStore != nil {
		return h.takeUsageOr(w, r, ctx, profileID, usageOutboundMail, "daily email limit reached; try again tomorrow")
	}
	counter := h.storesView().outboundMailCounter
	ok := counter != nil
	if !ok {
		return usageSlot{}, true
	}
	n, err := counter.CountOutboundMailSince(ctx, profileID, time.Now().Add(-24*time.Hour))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return usageSlot{}, false
	}
	if n >= outboundMailDailyCap {
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "daily email limit reached; try again tomorrow")
		return usageSlot{}, false
	}
	return usageSlot{}, true
}

type bounceSuppressionStore interface {
	IsSuppressedBounceRecipient(ctx context.Context, profileID, addr string) (bool, error)
}

func (h *Handler) rejectSuppressedBounceRecipient(w http.ResponseWriter, r *http.Request, ctx context.Context, profileID, addr string) bool {
	store := h.storesView().bounceSuppressionStore
	ok := store != nil
	if !ok {
		return false
	}
	suppressed, err := store.IsSuppressedBounceRecipient(ctx, profileID, addr)
	if err != nil {
		slog.WarnContext(ctx, "jobs: bounce suppression lookup failed", "error", err)
		return false
	}
	if suppressed {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "recipient previously bounced or marked spam")
		return true
	}
	return false
}

// isApplyInboxAddress reports whether addr is one of our inbound apply
// addresses; mailing one would loop back into an inbox.
func (h *Handler) isApplyInboxAddress(addr string) bool {
	if h.mail == nil {
		return false
	}
	addr = strings.ToLower(strings.TrimSpace(addr))
	for _, domain := range h.mail.InboundMailDomains() {
		if strings.HasSuffix(addr, "@"+domain) {
			return true
		}
	}
	return false
}
