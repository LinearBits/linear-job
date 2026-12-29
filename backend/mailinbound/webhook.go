package mailinbound

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"reflect"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/LinearBits/linear-bits/shared/telemetry"
	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/applymail"
)

// classifyTimeout caps how long an inbound mail waits on the labeler. Svix cuts
// the request off at 15s and retries, and the idempotency key is only recorded
// once the handler completes, so a classifier allowed to run to that same 15s
// would re-run the whole handler on every retry — re-notifying the user and
// burning another classifier call each time. The budget left here is what
// remains after the fetch and the store; an unlabeled mail is always preferable
// to a dropped or duplicated one.
const classifyTimeout = 5 * time.Second

// maxInboundWebhookRecipients bounds fan-out per webhook delivery so a single
// email cannot trigger unbounded DB writes, forwards, or LLM classification calls.
const maxInboundWebhookRecipients = 10

type classifyDeadlineKey struct{}

// AIKeyStore exposes per-profile BYOK OpenAI key lookup (implemented by the
// profile repository) without depending on jobs.
type AIKeyStore interface {
	GetOpenAIKeyForProfile(ctx context.Context, profileID string) (string, bool, error)
}

// InboundStore defines the persistence operations required by inbound email
// webhooks and the personal-email forward worker without importing jobs.
type InboundStore interface {
	emailForwardStore
	ResendWebhookEventProcessed(ctx context.Context, eventID string) (bool, error)
	TryRecordResendWebhookEvent(ctx context.Context, eventID, eventType string) (bool, error)
	// LookupInboxProfile returns nil for a suspended or erased account.
	LookupInboxProfile(ctx context.Context, localPart string) (*applymail.InboxProfile, error)
	// HeldInboxProfile returns a suspended, not erased account, whose mail is held.
	HeldInboxProfile(ctx context.Context, localPart string) (*applymail.InboxProfile, error)
	MarkEmailMessageSenderVerified(ctx context.Context, id int64, profileID string) error
	QuotesOutboundMessage(ctx context.Context, profileID, threadID string, messageIDs []string) (bool, error)
	OutboundThreadByMessageIDs(ctx context.Context, profileID string, messageIDs []string) (*applymail.EmailThread, error)
	IsCandidateAddress(ctx context.Context, profileID, address string) (bool, error)
	GetEmailMessageByProviderID(ctx context.Context, profileID, providerID string) (*applymail.EmailMessage, error)
	GetEmailThread(ctx context.Context, threadID, profileID string) (*applymail.EmailThread, error)
	FindEmailThreadByMessageIDs(ctx context.Context, profileID string, messageIDs []string) (*applymail.EmailThread, error)
	FindEmailThreadBySubject(ctx context.Context, profileID, counterpart, subject string) (*applymail.EmailThread, error)
	AppendEmailMessageToThread(ctx context.Context, threadID, profileID, subject, direction, providerID, from string, to []string, bodyText, bodyHTML string, raw json.RawMessage) (applymail.EmailMessage, error)
	MatchInboundApplication(ctx context.Context, profileID, subject, body string) (*applymail.InboundApplication, error)
	AppendEmailMessage(ctx context.Context, profileID string, applicationID, jobID *string, counterpart, subject, direction, providerID, from string, to []string, bodyText, bodyHTML string, raw json.RawMessage) (applymail.EmailThread, applymail.EmailMessage, error)
	ReviveEmailThread(ctx context.Context, profileID, threadID string) error
	InboundMailFlood(ctx context.Context, profileID string) bool
	ImportForwardedApplication(ctx context.Context, profileID, threadID string, sourceMessageID int64, candidate applymail.ForwardedApplication) (string, error)
	RecordRecruiterActivity(ctx context.Context, profileID, applicationID, label string, at time.Time) error
	AdvanceApplicationStatusFromMail(ctx context.Context, id, profileID, status string) error
	SetEmailMessageLabel(ctx context.Context, id int64, profileID, label string) (bool, error)
	ShouldForwardLabel(ctx context.Context, profileID, label string) bool
	SettleEmailForward(ctx context.Context, messageID int64, profileID string, forward bool) error
	UpsertInterviewEvent(ctx context.Context, in applymail.InterviewEventInput) (applymail.InterviewEvent, error)
	CreateInboundNotification(ctx context.Context, profileID, kind, title, body string, jobID, applicationID *string) error
}

// outboundDeliveryTelemetryStore is optionally implemented by InboundStore
// backends to persist bounce/complaint/delay statuses onto outbound messages.
type outboundDeliveryTelemetryStore interface {
	RecordOutboundEmailDeliveryStatus(ctx context.Context, providerEmailID, status, reason string, recipients []string) error
}

// Handler receives Resend email.received webhooks.
type Handler struct {
	mail                *sharedmail.Service
	repo                InboundStore
	profiles            AIKeyStore
	ai                  *resumeopenai.Client
	eventProcessed      func(context.Context, string) (bool, error)
	recordWebhookEvent  func(context.Context, string, string) (bool, error)
	fetchReceived       func(context.Context, string) (*sharedmail.ReceivedEmail, error)
	onApplicationChange func(context.Context, string, string)
}

// NewHandler wires Resend inbound processing onto an InboundStore.
// profiles/ai are optional: without them inbound mail is stored unlabeled.
func NewHandler(mailSvc *sharedmail.Service, repo InboundStore, profiles AIKeyStore, ai *resumeopenai.Client) *Handler {
	if repo != nil && reflect.ValueOf(repo).Kind() == reflect.Pointer && reflect.ValueOf(repo).IsNil() {
		repo = nil
	}
	h := &Handler{mail: mailSvc, repo: repo, profiles: profiles, ai: ai}
	if repo != nil {
		h.eventProcessed = repo.ResendWebhookEventProcessed
		h.recordWebhookEvent = repo.TryRecordResendWebhookEvent
	}
	if mailSvc != nil {
		h.fetchReceived = mailSvc.FetchReceivedEmail
	}
	return h
}

// SetApplicationChangeHook connects committed mail updates to the host's live application stream.
func (h *Handler) SetApplicationChangeHook(notify func(context.Context, string, string)) {
	h.onApplicationChange = notify
}

// Register mounts the webhook route.
func (h *Handler) Register(mux access.Router) {
	mux.HandleFunc("POST /api/mail/inbound/webhook", h.handleWebhook)
}

func (h *Handler) handleWebhook(w http.ResponseWriter, r *http.Request) {
	if h == nil || (h.repo == nil && (h.eventProcessed == nil || h.recordWebhookEvent == nil)) {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "inbound mail not configured")
		return
	}
	const maxWebhookBytes = 1 << 20
	payload, err := io.ReadAll(io.LimitReader(r.Body, maxWebhookBytes+1))
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "could not read body")
		return
	}
	if len(payload) > maxWebhookBytes {
		// A truncated body would only fail the signature check; say why.
		telemetry.Event(r.Context(), "webhook.inbound_mail", "outcome", "failure", "stage", "read", "reason", "payload_too_large")
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "webhook payload too large")
		return
	}
	secret := ""
	if h.mail != nil {
		secret = h.mail.WebhookSecret()
	}
	// Reject unsigned inbound webhooks in production. Without a configured
	// signing secret the payload cannot be authenticated, so accepting it
	// would let anyone inject email threads/notifications (matches the
	// billing webhook's "not configured" gate).
	if strings.TrimSpace(secret) == "" {
		telemetry.Event(
			r.Context(), "webhook.inbound_mail",
			"outcome", "failure",
			"stage", "configuration",
			"reason", "signing_secret_missing",
		)
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "inbound mail webhook not configured")
		return
	}
	if err := sharedmail.VerifyResendWebhook(secret, r.Header, payload); err != nil {
		telemetry.Failure(r.Context(), "webhook.inbound_mail", err, "stage", "signature")
		slog.WarnContext(r.Context(), "mailinbound: signature failed", "error", err)
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid signature")
		return
	}

	var envelope struct {
		Type string          `json:"type"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(payload, &envelope); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
		return
	}
	// The type and email id key the idempotency row (a text column).
	eventType := strings.TrimSpace(pgtext.Text(envelope.Type))
	if eventType == "" {
		eventType = "unknown"
	}

	var data struct {
		EmailID     string   `json:"email_id"`
		From        string   `json:"from"`
		To          []string `json:"to"`
		ReceivedFor []string `json:"received_for"`
		Subject     string   `json:"subject"`
		Reason      string   `json:"reason"`
		Bounce      struct {
			Message string `json:"message"`
		} `json:"bounce"`
	}
	if err := json.Unmarshal(envelope.Data, &data); err != nil {
		slog.WarnContext(r.Context(), "mailinbound: invalid webhook data payload", "eventType", eventType, "error", err)
	}
	data.EmailID = pgtext.Text(data.EmailID)
	eventID := strings.TrimSpace(data.EmailID)
	if eventID == "" {
		eventID = r.Header.Get("svix-id")
	}
	if eventID == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "missing email id")
		return
	}

	dedupeID := eventID
	if eventType != "" && eventType != "email.received" {
		dedupeID = eventType + ":" + eventID
	}

	processed, err := h.eventProcessed(r.Context(), dedupeID)
	if err != nil {
		telemetry.Failure(r.Context(), "webhook.inbound_mail", err, "stage", "idempotency_lookup")
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "webhook processing failed")
		return
	}
	if processed {
		telemetry.Event(
			r.Context(), "webhook.inbound_mail",
			"outcome", "success",
			"eventType", eventType,
			"duplicate", true,
		)
		slog.InfoContext(r.Context(), "mailinbound: duplicate webhook ignored", "eventId", eventID, "type", eventType)
		w.WriteHeader(http.StatusOK)
		return
	}
	if eventType != "" && eventType != "email.received" {
		if deliveryStatus, defaultReason := outboundDeliveryEvent(eventType); deliveryStatus != "" {
			reason := strings.TrimSpace(firstNonEmpty(data.Bounce.Message, data.Reason, defaultReason))
			if store, ok := h.repo.(outboundDeliveryTelemetryStore); ok && strings.TrimSpace(data.EmailID) != "" {
				if recErr := store.RecordOutboundEmailDeliveryStatus(r.Context(), data.EmailID, deliveryStatus, reason, data.To); recErr != nil {
					slog.WarnContext(r.Context(), "mailinbound: record delivery telemetry failed", "eventType", eventType, "emailId", data.EmailID, "error", recErr)
					telemetry.Failure(r.Context(), "webhook.outbound_delivery", recErr, "eventType", eventType)
					httputil.WriteErrForRequest(w, r, http.StatusInternalServerError, "", "webhook processing failed")
					return
				}
			}
		}
		h.commitAndOK(r.Context(), w, dedupeID, eventType)
		return
	}

	if strings.TrimSpace(data.EmailID) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "missing received email id")
		return
	}
	if h.fetchReceived == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "received email fetch not configured")
		return
	}
	received, err := h.fetchReceived(r.Context(), data.EmailID)
	if errors.Is(err, sharedmail.ErrReceivedEmailTooLarge) {
		// Keep the mail as a stub from what the webhook carried rather than
		// failing every retry and losing it.
		received = tooLargeReceivedStub(data.EmailID, data.From, data.Subject, data.To, envelope.Data)
		err = nil
	}
	if err != nil {
		telemetry.Failure(r.Context(), "webhook.inbound_mail", err, "stage", "provider_fetch", "eventType", eventType)
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "received email fetch failed")
		return
	}
	if received == nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadGateway, "", "received email fetch failed")
		return
	}

	// Route exclusively on SMTP envelope recipients when provided; never merge
	// attacker-controlled MIME To headers onto a real envelope delivery.
	var routeAddrs []string
	if len(data.ReceivedFor) > 0 {
		routeAddrs = append(routeAddrs, data.ReceivedFor...)
	} else {
		routeAddrs = append(routeAddrs, received.To...)
		routeAddrs = append(routeAddrs, data.To...)
	}
	var locals []string
	if h.mail != nil {
		for _, domain := range h.mail.InboundMailDomains() {
			locals = append(locals, localPartsForDomain(routeAddrs, domain)...)
		}
	}
	if len(locals) > maxInboundWebhookRecipients {
		slog.WarnContext(r.Context(), "mailinbound: capping excessive recipient fan-out", "count", len(locals), "cap", maxInboundWebhookRecipients)
		locals = locals[:maxInboundWebhookRecipients]
	}

	if len(locals) == 0 {
		slog.WarnContext(r.Context(), "mailinbound: no recipient on configured apply domain", "to", routeAddrs)
		h.commitAndOK(r.Context(), w, eventID, eventType)
		return
	}
	// Earlier and preferred aliases can name the same candidate. Deliver one
	// copy per candidate, with a recipient suffix when several aliases appear.
	baseProviderID := firstNonEmpty(received.ID, received.MessageID, eventID)
	seenProfiles := make(map[string]bool)
	if h.repo == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "inbound mail not configured")
		return
	}
	reqCtx := context.WithValue(r.Context(), classifyDeadlineKey{}, time.Now().Add(classifyTimeout))
	for _, local := range locals {
		profile, err := h.repo.LookupInboxProfile(reqCtx, local)
		deliver := h.deliverInbound
		if err == nil && profile == nil {
			profile, err = h.repo.HeldInboxProfile(reqCtx, local)
			deliver = h.holdInbound
		}
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "lookup failed")
			return
		}
		if profile == nil || !profile.ApplyInboxEnabled {
			slog.InfoContext(r.Context(), "mailinbound: no enabled inbox for local-part", "local", local)
			continue
		}
		if seenProfiles[profile.ProfileID] {
			continue
		}
		seenProfiles[profile.ProfileID] = true
		providerID := baseProviderID
		if len(locals) > 1 {
			providerID = baseProviderID + "#" + local
		}
		if code, msg, derr := deliver(reqCtx, profile, received, providerID, eventType); derr != nil {
			httputil.LogAndWriteErrForRequest(w, r, derr, code, msg)
			return
		}
	}
	h.commitAndOK(r.Context(), w, eventID, eventType)
}

// tooLargeReceivedStub is the stored stand-in for a mail too large to fetch,
// built from the webhook's own fields, made storable as sharedmail makes a
// fetched mail: a NUL, or a \u0000 or lone surrogate in jsonb, would fail the
// insert on every Svix retry.
func tooLargeReceivedStub(id, from, subject string, to []string, raw json.RawMessage) *sharedmail.ReceivedEmail {
	addresses := make([]string, len(to))
	for i, address := range to {
		addresses[i] = pgtext.Text(address)
	}
	stored, err := pgtext.JSONB(raw)
	if err != nil {
		stored = json.RawMessage(`{}`)
	}
	return &sharedmail.ReceivedEmail{
		ID: pgtext.Text(id), From: pgtext.Text(from), To: addresses, Subject: pgtext.Text(subject),
		Text:    "This email was too large to show here. Ask the sender for a shorter version, or check your personal inbox if forwarding is on.",
		RawJSON: stored,
	}
}

// inboundBodyText is the mail's text part, or its HTML as text. Some senders
// attach a text part holding only blank lines, which would show as no message.
func inboundBodyText(received *sharedmail.ReceivedEmail) string {
	if strings.TrimSpace(received.Text) != "" {
		return received.Text
	}
	return stripTags(mailTextBlockBreakRe.ReplaceAllString(received.HTML, "\n"))
}

// deliverInbound stores one received email in one candidate's inbox, labels
// it, settles its personal copy and notifies. Idempotent per profile and
// provider id, so a provider retry is safe. On failure it returns the status
// and message to answer with; the caller does not commit the event.
func (h *Handler) deliverInbound(ctx context.Context, profile *applymail.InboxProfile, received *sharedmail.ReceivedEmail, providerID, eventType string) (int, string, error) {
	var err error
	fromAddr := normalizeAddress(received.From)
	subject := applymail.OneLineHeader(received.Subject)
	bodyText := inboundBodyText(received)

	// Correlate by the message-ids this reply quotes before falling back to the
	// counterpart heuristic: a shared no-reply@ sender (Greenhouse, Lever) is
	// the counterpart for many applications, and the heuristic silently attaches
	// to whichever of them is most recently active — inheriting the wrong job.
	var thread applymail.EmailThread
	trustedThread := false
	var msg applymail.EmailMessage
	existing, lookupErr := h.repo.GetEmailMessageByProviderID(ctx, profile.ProfileID, providerID)
	if lookupErr != nil {
		return http.StatusInternalServerError, "message lookup failed", lookupErr
	}
	if existing != nil {
		// A redelivery of a message already stored and labeled: the classifier
		// (a paid LLM call) and the notification already ran, so just ack it.
		if strings.TrimSpace(existing.Label) != "" {
			// An earlier delivery may have stopped between the label and the
			// forward; queuing is idempotent per message, so make sure of it.
			h.forwardIfWanted(ctx, profile, existing.ID, existing.Label, existing.Subject)
			return 0, "", nil
		}
		msg = *existing
		knownThread, threadErr := h.repo.GetEmailThread(ctx, msg.ThreadID, profile.ProfileID)
		if threadErr != nil {
			return http.StatusInternalServerError, "thread lookup failed", threadErr
		}
		if knownThread == nil {
			return http.StatusInternalServerError, "thread lookup failed", errors.New("thread lookup failed")
		}
		thread = *knownThread
		trustedThread = h.quotesCandidateMail(ctx, profile.ProfileID, thread.ID, referencedMessageIDs(received.RawJSON))
	} else {
		quoted := referencedMessageIDs(received.RawJSON)
		if own, oerr := h.repo.OutboundThreadByMessageIDs(ctx, profile.ProfileID, quoted); oerr != nil {
			slog.WarnContext(ctx, "mailinbound: outbound reference lookup failed", "error", oerr)
		} else if own != nil {
			thread, trustedThread = *own, true
		}
		if thread.ID == "" {
			if known, ferr := h.repo.FindEmailThreadByMessageIDs(ctx, profile.ProfileID, quoted); ferr != nil {
				slog.WarnContext(ctx, "mailinbound: message-id correlation failed", "error", ferr)
			} else if known != nil {
				thread = *known
			}
		}
		// No quoted id we know: the same sender on the same subject (reply
		// prefixes aside) is the same conversation.
		if thread.ID == "" {
			if known, serr := h.repo.FindEmailThreadBySubject(ctx, profile.ProfileID, fromAddr, subject); serr != nil {
				slog.WarnContext(ctx, "mailinbound: subject correlation failed", "error", serr)
			} else if known != nil {
				thread = *known
			}
		}
		if thread.ID != "" {
			msg, err = h.repo.AppendEmailMessageToThread(ctx, thread.ID, profile.ProfileID, subject, "inbound", providerID, fromAddr, received.To, bodyText, received.HTML, received.RawJSON)
		} else {
			var appID, jobID *string
			matched, matchErr := h.repo.MatchInboundApplication(ctx, profile.ProfileID, subject, bodyText)
			if matchErr != nil {
				return http.StatusInternalServerError, "application lookup failed", matchErr
			}
			if matched != nil {
				appID = &matched.ID
				if matched.JobID != "" {
					jobID = &matched.JobID
				}
			}
			thread, msg, err = h.repo.AppendEmailMessage(
				ctx,
				profile.ProfileID,
				appID,
				jobID,
				fromAddr,
				subject,
				"inbound",
				providerID,
				fromAddr,
				received.To,
				bodyText,
				received.HTML,
				received.RawJSON,
			)
		}
	}
	if err != nil {
		telemetry.Failure(ctx, "webhook.inbound_mail", err, "stage", "message_store", "eventType", eventType)
		return http.StatusInternalServerError, "store failed", err
	}
	senderVerified, err := h.recordSenderVerdict(ctx, profile.ProfileID, msg, received.RawJSON)
	if err != nil {
		return http.StatusInternalServerError, "sender verdict failed", err
	}

	// New mail brings an archived or deleted thread back to the inbox.
	if h.repo != nil && thread.ID != "" {
		if rerr := h.repo.ReviveEmailThread(ctx, profile.ProfileID, thread.ID); rerr != nil {
			slog.WarnContext(ctx, "mailinbound: thread revive failed", "thread", thread.ID, "error", rerr)
		}
	}

	// Labeling runs only after the mail is durably stored, and every failure
	// path below leaves it stored-and-unlabeled rather than failing the webhook.
	// Past the hourly cap, mail is still stored but not classified (a call on
	// the candidate's own AI key) or announced, so a flood costs nothing.
	flood := h.repo.InboundMailFlood(ctx, profile.ProfileID)
	forwarded, parsedForward := applymail.ParseForwardedApplication(subject, bodyText)
	isForward := parsedForward || strings.HasPrefix(strings.ToLower(subject), "fw:") || strings.HasPrefix(strings.ToLower(subject), "fwd:") || strings.Contains(strings.ToLower(bodyText), "forwarded message")
	if !flood && parsedForward && senderVerified && thread.ApplicationID == "" && h.fromCandidate(ctx, profile.ProfileID, fromAddr) {
		if id, importErr := h.repo.ImportForwardedApplication(ctx, profile.ProfileID, thread.ID, msg.ID, forwarded); importErr != nil {
			slog.WarnContext(ctx, "mailinbound: forward import failed", "message", msg.ID, "error", importErr)
		} else {
			thread.ApplicationID = id
		}
	}

	var classification emailClassification
	if flood {
		slog.WarnContext(ctx, "mailinbound: hourly inbound cap reached; storing without labeling", "profile", profile.ProfileID)
	} else {
		classification = h.classify(ctx, profile.ProfileID, subject, fromAddr, bodyText)
	}
	if !flood && !isForward && trustedThread && classification.Confidence >= 55 {
		if activityErr := h.repo.RecordRecruiterActivity(ctx, profile.ProfileID, thread.ApplicationID, classification.Label, msg.ReceivedAt); activityErr != nil {
			slog.WarnContext(ctx, "mailinbound: application activity failed", "message", msg.ID, "error", activityErr)
		}
	}
	label := classification.Label
	// Only a reply quoting mail the candidate sent moves a stage. Failed stage
	// writes stay unlabeled and return 500 so retries preserve the transition.
	if !isForward && trustedThread && classification.Confidence >= 60 {
		if status := applicationStatusForMailLabel(label); status != "" && thread.ApplicationID != "" {
			if err := h.repo.AdvanceApplicationStatusFromMail(ctx, thread.ApplicationID, profile.ProfileID, status); err != nil {
				telemetry.Failure(ctx, "webhook.inbound_mail", err, "stage", "application_transition", "eventType", eventType)
				return http.StatusInternalServerError, "application transition failed", err
			}
			if h.onApplicationChange != nil {
				// Let the interview record land before clients read the new stage and calendar.
				defer h.onApplicationChange(ctx, profile.ProfileID, thread.ApplicationID)
			}
		}
	}
	if label != "" {
		if _, err := h.repo.SetEmailMessageLabel(ctx, msg.ID, profile.ProfileID, label); err != nil {
			slog.WarnContext(ctx, "mailinbound: label persist failed", "message", msg.ID, "error", err)
			label = ""
		}
	}

	if flood {
		// Past the cap the personal copy goes too: forwarding a flood would
		// relay it from the platform's domain and spend the shared send cap.
		if err := h.repo.SettleEmailForward(ctx, msg.ID, profile.ProfileID, false); err != nil {
			slog.WarnContext(ctx, "mailinbound: flood forward drop failed", "message", msg.ID, "profile", profile.ProfileID, "error", err)
		}
	} else {
		h.forwardIfWanted(ctx, profile, msg.ID, label, subject)
	}

	// Anyone can send "choose a time" and a link under any From. A first
	// invite to the alias is rarely a reply, so it still lands in Interviews,
	// but only an authenticated sender's reply to the candidate's own mail
	// keeps its links and its application.
	var interviewEvent *applymail.InterviewEvent
	if !isForward && label == "interview" && classification.Confidence >= 60 {
		applicationID, jobID := thread.ApplicationID, thread.JobID
		actionURL, location, summary := classification.ActionURL, classification.Location, classification.Summary
		startsAt, endsAt := classificationTimes(classification, time.Now().UTC())
		eventTitle := firstNonEmpty(subject, "Interview request")
		if classification.JobTitle != "" && classification.CompanyName != "" && !strings.Contains(strings.ToLower(eventTitle), strings.ToLower(classification.CompanyName)) {
			eventTitle = classification.CompanyName + " — " + classification.JobTitle
		}
		if !trustedThread || !senderVerified {
			applicationID, jobID, actionURL = "", "", ""
			if containsLink(location) {
				location = ""
			}
			summary, eventTitle = scrubLinks(summary), firstNonEmpty(scrubLinks(eventTitle), "Interview request")
		}
		counterpartLabel := fromAddr
		if classification.RecruiterName != "" && fromAddr != "" && !strings.Contains(strings.ToLower(fromAddr), strings.ToLower(classification.RecruiterName)) {
			counterpartLabel = classification.RecruiterName + " <" + fromAddr + ">"
		}
		event, eventErr := h.repo.UpsertInterviewEvent(ctx, applymail.InterviewEventInput{
			ProfileID:       profile.ProfileID,
			SourceMessageID: msg.ID,
			ThreadID:        thread.ID,
			ApplicationID:   applicationID,
			JobID:           jobID,
			Title:           eventTitle,
			Counterpart:     counterpartLabel,
			Summary:         summary,
			Confidence:      classification.Confidence,
			StartsAt:        startsAt,
			EndsAt:          endsAt,
			Timezone:        classification.Timezone,
			Location:        location,
			ActionURL:       actionURL,
		})
		if eventErr != nil {
			slog.WarnContext(ctx, "mailinbound: interview event creation failed", "message", msg.ID, "error", eventErr)
		} else {
			interviewEvent = &event
		}
	}
	title := "New email reply"
	if subject != "" {
		title = "Reply: " + subject
	}
	if prefix := labelTitlePrefix(label); prefix != "" {
		title = prefix + ": " + firstNonEmpty(subject, "new message")
	}
	// Prefixes let the inbox UI deep-link to the detected interview and its mail.
	kind := "email_reply"
	body := "mail-thread:" + thread.ID + "\n"
	if interviewEvent != nil {
		kind = "interview_request"
		body = "interview-event:" + interviewEvent.ID + "\n" + body
		body += interviewNoticeText(interviewEvent)
	} else if fromAddr != "" {
		body += "From " + fromAddr + " — open your Inbox to read the full thread."
	} else {
		body += "A message arrived at your apply address — open your Inbox to read it."
	}
	var jobID, appID *string
	if thread.JobID != "" {
		jobID = &thread.JobID
	}
	if thread.ApplicationID != "" {
		appID = &thread.ApplicationID
	}
	if flood {
		return 0, "", nil
	}
	if err := h.repo.CreateInboundNotification(ctx, profile.ProfileID, kind, title, body, jobID, appID); err != nil {
		slog.WarnContext(ctx, "mailinbound: notification failed", "error", err)
	}
	return 0, "", nil
}
