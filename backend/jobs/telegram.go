package jobs

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// The Telegram assistant (migration 409): a candidate links one chat with a
// short code, gets a daily summary there, and approves or declines matches
// from its buttons. Off unless TELEGRAM_BOT_TOKEN is set; the webhook trusts
// only requests carrying TELEGRAM_WEBHOOK_SECRET.

const (
	telegramCodeTTL      = 15 * time.Minute
	telegramCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	telegramWorkerTick   = 10 * time.Minute
	telegramMatchButtons = 3
)

type telegramBot struct {
	token, username, secret, base string
	client                        *http.Client
}

// telegramFromEnv reads the bot configuration; nil means Telegram is off.
func telegramFromEnv() *telegramBot {
	token := strings.TrimSpace(os.Getenv("TELEGRAM_BOT_TOKEN"))
	if token == "" {
		return nil
	}
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("TELEGRAM_API_BASE")), "/")
	if base == "" {
		base = "https://api.telegram.org"
	}
	return &telegramBot{
		token: token, base: base,
		username: strings.TrimPrefix(strings.TrimSpace(os.Getenv("TELEGRAM_BOT_USERNAME")), "@"),
		secret:   strings.TrimSpace(os.Getenv("TELEGRAM_WEBHOOK_SECRET")),
		client:   &http.Client{Timeout: 10 * time.Second},
	}
}

type tgButton struct {
	Text         string `json:"text"`
	CallbackData string `json:"callback_data"`
}

type telegramHTTPError struct {
	method string
	status int
}

func (e telegramHTTPError) Error() string {
	return fmt.Sprintf("telegram %s: HTTP %d", e.method, e.status)
}

func (b *telegramBot) call(ctx context.Context, method string, payload any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.base+"/bot"+b.token+"/"+method, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := b.client.Do(req)
	if err != nil {
		// *url.Error quotes the request URL, which carries the bot token.
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			return fmt.Errorf("telegram %s: %w", method, urlErr.Err)
		}
		return fmt.Errorf("telegram %s: request failed", method)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64*1024))
	if resp.StatusCode >= 300 {
		return telegramHTTPError{method: method, status: resp.StatusCode}
	}
	return nil
}

func (b *telegramBot) send(ctx context.Context, chatID int64, text string, rows [][]tgButton) error {
	payload := map[string]any{"chat_id": chatID, "text": text, "disable_web_page_preview": true}
	if len(rows) > 0 {
		payload["reply_markup"] = map[string]any{"inline_keyboard": rows}
	}
	return b.call(ctx, "sendMessage", payload)
}

// TelegramLink is the candidate's Telegram connection.
type TelegramLink struct {
	Linked       bool `json:"linked"`
	DailySummary bool `json:"dailySummary"`
	SummaryHour  int  `json:"summaryHour"`
	chatID       int64
}

// telegramStore is optional so handler fakes need not implement it.
type telegramStore interface {
	GetTelegramLink(ctx context.Context, profileID string) (*TelegramLink, error)
	SetTelegramLinkCode(ctx context.Context, profileID, codeHash string, expires time.Time) error
	LinkTelegramChat(ctx context.Context, codeHash string, chatID int64) (profileID string, ok bool, err error)
	ProfileForTelegramChat(ctx context.Context, chatID int64) (string, bool, error)
	UpdateTelegramSettings(ctx context.Context, profileID string, daily *bool, hour *int) error
	DeleteTelegramLink(ctx context.Context, profileID string) error
	UnlinkTelegramChat(ctx context.Context, chatID int64) error
	ClaimTelegramSummaries(ctx context.Context, hour int, today time.Time) ([]telegramDue, error)
	ReleaseTelegramSummary(ctx context.Context, due telegramDue, today time.Time) error
}

type telegramDue struct {
	ProfileID string
	ChatID    int64
}

func (h *Handler) telegramParts(w http.ResponseWriter) (*telegramBot, telegramStore, bool) {
	store, ok := h.repo.(telegramStore)
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "Telegram is not available")
		return nil, nil, false
	}
	return telegramFromEnv(), store, true
}

func (h *Handler) handleGetTelegram(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	bot, store, ok := h.telegramParts(w)
	if !ok {
		return
	}
	link, err := store.GetTelegramLink(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if link == nil {
		link = &TelegramLink{DailySummary: true, SummaryHour: 8}
	}
	out := map[string]any{"configured": bot != nil, "link": link}
	if bot != nil {
		out["botUsername"] = bot.username
	}
	httputil.WriteJSON(w, http.StatusOK, out)
}

func newTelegramCode() (string, error) {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, len(buf))
	for i, b := range buf {
		out[i] = telegramCodeAlphabet[int(b)%len(telegramCodeAlphabet)]
	}
	return string(out), nil
}

func (h *Handler) handleTelegramLinkCode(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if state, ok := h.auth.(impersonationState); ok && state.IsImpersonating(r.Context()) {
		httputil.WriteErr(w, http.StatusForbidden, "link Telegram from your own account, not while impersonating")
		return
	}
	bot, store, ok := h.telegramParts(w)
	if !ok {
		return
	}
	if bot == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "Telegram is not set up on this server")
		return
	}
	code, err := newTelegramCode()
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "could not make a code")
		return
	}
	expires := time.Now().Add(telegramCodeTTL)
	if err := store.SetTelegramLinkCode(r.Context(), p.ID, hashSecret(code), expires); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	out := map[string]any{"code": code, "expiresAt": expires.UTC(), "expiresInSeconds": int(telegramCodeTTL.Seconds())}
	if bot.username != "" {
		out["deepLink"] = "https://t.me/" + bot.username + "?start=" + code
	}
	httputil.WriteJSON(w, http.StatusOK, out)
}

func (h *Handler) handlePatchTelegram(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok || h.refuseConnectionChangeWhileImpersonating(w, r) {
		return
	}
	_, store, ok := h.telegramParts(w)
	if !ok {
		return
	}
	var body struct {
		DailySummary *bool `json:"dailySummary"`
		SummaryHour  *int  `json:"summaryHour"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.SummaryHour != nil && (*body.SummaryHour < 0 || *body.SummaryHour > 23) {
		httputil.WriteErr(w, http.StatusBadRequest, "pick an hour from 0 to 23")
		return
	}
	if err := store.UpdateTelegramSettings(r.Context(), p.ID, body.DailySummary, body.SummaryHour); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	link, err := store.GetTelegramLink(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"link": link})
}

func (h *Handler) handleDeleteTelegram(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok || h.refuseConnectionChangeWhileImpersonating(w, r) {
		return
	}
	_, store, ok := h.telegramParts(w)
	if !ok {
		return
	}
	if err := store.DeleteTelegramLink(r.Context(), p.ID); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type tgUpdate struct {
	Message *struct {
		Chat struct {
			ID   int64  `json:"id"`
			Type string `json:"type"`
		} `json:"chat"`
		Text string `json:"text"`
	} `json:"message"`
	CallbackQuery *struct {
		ID      string `json:"id"`
		Data    string `json:"data"`
		Message *struct {
			Chat struct {
				ID int64 `json:"id"`
			} `json:"chat"`
		} `json:"message"`
	} `json:"callback_query"`
}

// handleTelegramWebhook takes Telegram's updates. It always answers 200 once
// the secret checks out, so Telegram does not retry a message forever.
func (h *Handler) handleTelegramWebhook(w http.ResponseWriter, r *http.Request) {
	bot := telegramFromEnv()
	store, ok := h.repo.(telegramStore)
	if bot == nil || !ok || bot.secret == "" ||
		subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Telegram-Bot-Api-Secret-Token")), []byte(bot.secret)) != 1 {
		httputil.WriteErr(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	var update tgUpdate
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&update); err != nil {
		w.WriteHeader(http.StatusOK)
		return
	}
	ctx := r.Context()
	switch {
	case update.Message != nil:
		h.telegramMessage(ctx, bot, store, update.Message.Chat.ID, update.Message.Chat.Type, strings.TrimSpace(update.Message.Text))
	case update.CallbackQuery != nil && update.CallbackQuery.Message != nil:
		answer := h.telegramCallback(ctx, store, update.CallbackQuery.Message.Chat.ID, update.CallbackQuery.Data)
		_ = bot.call(ctx, "answerCallbackQuery", map[string]any{"callback_query_id": update.CallbackQuery.ID, "text": answer})
	}
	w.WriteHeader(http.StatusOK)
}

func (h *Handler) telegramMessage(ctx context.Context, bot *telegramBot, store telegramStore, chatID int64, chatType, text string) {
	reply := func(msg string) {
		if err := bot.send(ctx, chatID, msg, nil); err != nil {
			slog.Warn("jobs: telegram reply failed", "error", err)
		}
	}
	if chatType != "" && chatType != "private" {
		reply("LinearBits Jobs works in a private chat only.")
		return
	}
	command, arg, _ := strings.Cut(text, " ")
	command = strings.SplitN(command, "@", 2)[0]
	switch command {
	case "/start":
		code := strings.ToUpper(strings.TrimSpace(arg))
		if code == "" {
			reply("Hi! Open LinearBits Jobs › Settings › Telegram, get a link code, and send it here as /start CODE.")
			return
		}
		profileID, linked, err := store.LinkTelegramChat(ctx, hashSecret(code), chatID)
		if err != nil {
			slog.Warn("jobs: telegram link failed", "error", err)
			reply("Something went wrong. Try again in a moment.")
			return
		}
		if !linked {
			reply("That code is unknown or expired. Get a fresh one in LinearBits Jobs › Settings › Telegram.")
			return
		}
		link, _ := store.GetTelegramLink(ctx, profileID)
		hour := 8
		if link != nil {
			hour = link.SummaryHour
		}
		reply(fmt.Sprintf("Linked to LinearBits Jobs. You'll get a summary every day at %02d:00 UTC. Send /summary any time, or /stop to unlink.", hour))
	case "/summary":
		profileID, found, err := store.ProfileForTelegramChat(ctx, chatID)
		if err != nil || !found {
			reply("This chat isn't linked. Get a link code in LinearBits Jobs › Settings › Telegram.")
			return
		}
		if p, err := h.profileByID(ctx, profileID); err != nil || !h.connectorAllowed(ctx, p) {
			reply("Your LinearBits Jobs account is unavailable.")
			return
		}
		if err := h.sendTelegramSummary(ctx, bot, profileID, chatID); err != nil {
			slog.Warn("jobs: telegram summary failed", "error", err)
		}
	case "/stop":
		if err := store.UnlinkTelegramChat(ctx, chatID); err != nil {
			slog.Warn("jobs: telegram unlink failed", "error", err)
		}
		reply("Unlinked. You won't hear from LinearBits Jobs here again unless you link it once more.")
	default:
		reply("Commands: /summary for today's summary, /stop to unlink.")
	}
}

// telegramCallback runs an Approve or Decline button: "a:<application>" or
// "d:<application>". The chat must be linked to the application's owner.
func (h *Handler) telegramCallback(ctx context.Context, store telegramStore, chatID int64, data string) string {
	action, appID, ok := strings.Cut(data, ":")
	if !ok || (action != "a" && action != "d") {
		return "Unknown action."
	}
	if _, err := database.ParseUUID(appID); err != nil {
		return "Unknown match."
	}
	profileID, found, err := store.ProfileForTelegramChat(ctx, chatID)
	if err != nil || !found {
		return "This chat isn't linked any more."
	}
	p, err := h.profileByID(ctx, profileID)
	if err != nil || !h.connectorAllowed(ctx, p) {
		return "Your account is unavailable."
	}
	app, err := h.repo.GetApplication(ctx, appID, profileID)
	if err != nil || app == nil {
		return "That match isn't waiting any more."
	}
	decision := "approve"
	if action == "d" {
		decision = "decline"
	}
	if _, err := h.decideMatch(ctx, p, app, decision, "", "telegram"); err != nil {
		var userErr mcpUserError
		if errors.As(err, &userErr) {
			return clampLen(userErr.msg, 190)
		}
		slog.Warn("jobs: telegram decision failed", "error", err)
		return "Something went wrong. Try again in the app."
	}
	if decision == "approve" {
		return "Approved: AI Apply will apply to " + clampLen(app.JobTitle, 80) + "."
	}
	return "Declined: " + clampLen(app.JobTitle, 80) + "."
}

// sendTelegramSummary writes the day's summary with buttons for the top
// matches waiting for review.
func (h *Handler) sendTelegramSummary(ctx context.Context, bot *telegramBot, profileID string, chatID int64) error {
	lines := []string{"Your LinearBits Jobs summary"}
	if unread, err := h.repo.CountEmailUnread(ctx, profileID); err == nil && unread > 0 {
		lines = append(lines, fmt.Sprintf("• %d unread message%s in your apply inbox", unread, pluralSuffix(unread)))
	}
	var rows [][]tgButton
	if matches, err := h.waitingMatches(ctx, profileID); err == nil {
		waiting := 0
		for _, a := range matches {
			waiting++
			if len(rows) < telegramMatchButtons {
				rows = append(rows, []tgButton{
					{Text: "✓ " + clampLen(a.JobTitle+" · "+a.JobCompany, 48), CallbackData: "a:" + a.ID},
					{Text: "✕ Decline", CallbackData: "d:" + a.ID},
				})
			}
		}
		if waiting > 0 {
			lines = append(lines, fmt.Sprintf("• %d match%s waiting for you", waiting, pluralSuffixES(waiting)))
		}
	}
	if events, err := h.repo.ListInterviewEvents(ctx, profileID, false); err == nil {
		var next *InterviewEvent
		now := time.Now()
		for i := range events {
			e := &events[i]
			if e.StartsAt != nil && e.StartsAt.After(now) && (next == nil || e.StartsAt.Before(*next.StartsAt)) {
				next = e
			}
		}
		if next != nil {
			lines = append(lines, "• Next interview: "+clampLen(next.Title, 80)+", "+next.StartsAt.UTC().Format("Mon Jan 2, 15:04 UTC"))
		}
	}
	if len(lines) == 1 {
		lines = append(lines, "Nothing new today. We'll tell you when matches or mail arrive.")
	}
	if len(rows) > 0 {
		lines = append(lines, "", "Approve a match to let AI Apply apply (one credit), or decline it:")
	}
	return bot.send(ctx, chatID, strings.Join(lines, "\n"), rows)
}

func pluralSuffixES(n int) string {
	if n == 1 {
		return ""
	}
	return "es"
}

// StartTelegramWorker sends each linked candidate's daily summary in the hour
// they chose (UTC), once a day.
func StartTelegramWorker(ctx context.Context, h *Handler, enabled access.Switch) {
	if h == nil {
		return
	}
	store, ok := h.repo.(telegramStore)
	if !ok {
		return
	}
	ticker := time.NewTicker(telegramWorkerTick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		bot := telegramFromEnv()
		if bot == nil || !enabled.On(ctx) {
			continue
		}
		RunTelegramSummaries(ctx, h, bot, store, time.Now().UTC())
	}
}

// RunTelegramSummaries sends the summaries due at now's hour. Each is claimed
// for the day before it is sent, so every replica can run this worker without
// sending one twice. Known temporary provider failures release the claim.
func RunTelegramSummaries(ctx context.Context, h *Handler, bot *telegramBot, store telegramStore, now time.Time) {
	due, err := store.ClaimTelegramSummaries(ctx, now.Hour(), now)
	if err != nil {
		slog.Warn("jobs: telegram summaries claim failed", "error", err)
		return
	}
	for _, d := range due {
		if ctx.Err() != nil {
			return
		}
		if p, err := h.profileByID(ctx, d.ProfileID); err != nil || !h.connectorAllowed(ctx, p) {
			continue
		}
		if err := h.sendTelegramSummary(ctx, bot, d.ProfileID, d.ChatID); err != nil {
			slog.Warn("jobs: telegram summary failed", "profile", d.ProfileID, "error", err)
			var response telegramHTTPError
			if errors.As(err, &response) && (response.status == http.StatusTooManyRequests || response.status >= 500) {
				if err := store.ReleaseTelegramSummary(ctx, d, now); err != nil {
					slog.Warn("jobs: telegram summary retry could not be scheduled", "profile", d.ProfileID, "error", err)
				}
			}
		}
	}
}

// --- Repository ---

func (r *Repository) GetTelegramLink(ctx context.Context, profileID string) (*TelegramLink, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var link TelegramLink
	var chatID *int64
	err = r.db.Pool().QueryRow(ctx, `
select chat_id, daily_summary, summary_hour from linear_job.jobtrace_telegram_links where profile_id = $1`, pid).
		Scan(&chatID, &link.DailySummary, &link.SummaryHour)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if chatID != nil {
		link.Linked, link.chatID = true, *chatID
	}
	return &link, nil
}

func (r *Repository) SetTelegramLinkCode(ctx context.Context, profileID, codeHash string, expires time.Time) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_telegram_links (profile_id, link_code_hash, code_expires_at)
values ($1, $2, $3)
on conflict (profile_id) do update
   set link_code_hash = excluded.link_code_hash, code_expires_at = excluded.code_expires_at, updated_at = now()`,
		pid, codeHash, expires)
	return err
}

// LinkTelegramChat redeems a link code. A chat belongs to one candidate, so
// linking it here unlinks it anywhere else.
func (r *Repository) LinkTelegramChat(ctx context.Context, codeHash string, chatID int64) (string, bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return "", false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var profileID string
	err = tx.QueryRow(ctx, `select l.profile_id::text from linear_job.jobtrace_telegram_links l join public.profiles p on p.id = l.profile_id
 where l.link_code_hash = $1 and l.code_expires_at > now() and p.account_status <> 'suspended' and not p.is_anonymous for update of l`, codeHash).Scan(&profileID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_telegram_links set chat_id = null, linked_at = null, updated_at = now()
 where chat_id = $1 and profile_id <> $2::uuid`, chatID, profileID); err != nil {
		return "", false, err
	}
	if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_telegram_links
   set chat_id = $2, linked_at = now(), link_code_hash = null, code_expires_at = null, updated_at = now()
 where profile_id = $1::uuid`, profileID, chatID); err != nil {
		return "", false, err
	}
	return profileID, true, tx.Commit(ctx)
}

func (r *Repository) ProfileForTelegramChat(ctx context.Context, chatID int64) (string, bool, error) {
	var profileID string
	err := r.db.Pool().QueryRow(ctx, `
select profile_id::text from linear_job.jobtrace_telegram_links where chat_id = $1`, chatID).Scan(&profileID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	return profileID, err == nil, err
}

func (r *Repository) UpdateTelegramSettings(ctx context.Context, profileID string, daily *bool, hour *int) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_telegram_links (profile_id, daily_summary, summary_hour)
values ($1, coalesce($2, true), coalesce($3::smallint, 8))
on conflict (profile_id) do update
   set daily_summary = coalesce($2, jobtrace_telegram_links.daily_summary),
       summary_hour = coalesce($3::smallint, jobtrace_telegram_links.summary_hour),
       updated_at = now()`, pid, daily, hour)
	return err
}

func (r *Repository) DeleteTelegramLink(ctx context.Context, profileID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_telegram_links where profile_id = $1`, pid)
	return err
}

func (r *Repository) UnlinkTelegramChat(ctx context.Context, chatID int64) error {
	_, err := r.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_telegram_links where chat_id = $1`, chatID)
	return err
}

func (r *Repository) ClaimTelegramSummaries(ctx context.Context, hour int, today time.Time) ([]telegramDue, error) {
	rows, err := r.db.Pool().Query(ctx, `
update linear_job.jobtrace_telegram_links l set last_summary_on = $2::date
 where l.profile_id in (
   select profile_id from linear_job.jobtrace_telegram_links
    where chat_id is not null and daily_summary and summary_hour = $1
      and (last_summary_on is null or last_summary_on < $2::date)
    limit 500 for update skip locked)
returning l.profile_id::text, l.chat_id`, hour, today.Format(time.DateOnly))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []telegramDue{}
	for rows.Next() {
		var d telegramDue
		if err := rows.Scan(&d.ProfileID, &d.ChatID); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (r *Repository) ReleaseTelegramSummary(ctx context.Context, due telegramDue, today time.Time) error {
	pid, err := database.ParseUUID(due.ProfileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `update linear_job.jobtrace_telegram_links set last_summary_on = null
		where profile_id = $1 and chat_id = $2 and last_summary_on = $3::date`, pid, due.ChatID, today.Format(time.DateOnly))
	return err
}
