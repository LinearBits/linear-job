package jobs

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/telemetry"
)

const (
	aiApplySharedPasswordMin = 12
	aiApplyPasswordMax       = 200
	// aiApplyRevealLimit bounds how fast one session can read saved portal
	// passwords back, per profile and process.
	aiApplyRevealLimit  = 20
	aiApplyRevealWindow = time.Hour
	// aiApplySharedPasswordSiteKey names the shared default password in audit
	// events, which otherwise carry the employer site's key.
	aiApplySharedPasswordSiteKey = "shared-default"
)

// sharedPasswordProblem says why a shared portal password is refused, or "".
// The shared password signs up on every employer portal, so it must be long
// and not one an attacker tries first.
func sharedPasswordProblem(pw string) string {
	if len(pw) > aiApplyPasswordMax || utf8.RuneCountInString(pw) < aiApplySharedPasswordMin {
		return "password must be 12–200 characters"
	}
	if commonPassword(pw) {
		return "password is too common; choose one that is harder to guess"
	}
	return ""
}

// storedSharedPasswordWeak reports a saved shared password that predates the
// current rule. AI Apply keeps it but signs up with per-site passwords instead.
func storedSharedPasswordWeak(profileID string, enc []byte) bool {
	if len(enc) == 0 {
		return false
	}
	plain, err := sharedcrypto.DecryptSecretScoped(enc, AIApplySitePasswordScope(profileID))
	return err == nil && plain != "" && sharedPasswordProblem(plain) != ""
}

// commonPassword matches an embedded denylist without a network call: common
// base words dressed with years, digits, symbols and leetspeak, repeats, and
// keyboard or alphabet runs.
func commonPassword(pw string) bool {
	lower := strings.ToLower(strings.Join(strings.Fields(pw), ""))
	if repeatsUnit(lower, 4) || passwordRun(lower) {
		return true
	}
	core := passwordCore(lower)
	if core == "" {
		return false
	}
	if commonPasswordWords[core] || commonPasswordWords[strings.TrimPrefix(core, "my")] {
		return true
	}
	for n := 1; n < len(core); n++ {
		if len(core)%n == 0 && strings.Repeat(core[:n], len(core)/n) == core && (n <= 3 || commonPasswordWords[core[:n]]) {
			return true
		}
	}
	return false
}

func repeatsUnit(s string, maxUnit int) bool {
	for n := 1; n <= maxUnit && n < len(s); n++ {
		if len(s)%n == 0 && strings.Repeat(s[:n], len(s)/n) == s {
			return true
		}
	}
	return false
}

var passwordRuns = []string{
	"01234567890123456789", "98765432109876543210",
	"abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz", "zyxwvutsrqponmlkjihgfedcbazyxwvutsrqponmlkjihgfedcba",
	"qwertyuiopasdfghjklzxcvbnmqwertyuiop", "qazwsxedcrfvtgbyhnujmikolp",
	"1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p", "zaq1xsw2cde3vfr4bgt5nhy6mju7ki8lo9p0",
	"1q2w3e4r5t6y7u8i9o0p", "q1w2e3r4t5y6u7i8o9p0", "!@#$%^&*()_+!@#$%^&*()_+",
}

func passwordRun(s string) bool {
	if len(s) < 4 {
		return false
	}
	for _, run := range passwordRuns {
		if strings.Contains(run, s) {
			return true
		}
	}
	return false
}

var leet = strings.NewReplacer("0", "o", "1", "i", "3", "e", "4", "a", "5", "s", "7", "t", "8", "b")

// passwordCore drops the digits and symbols around a password and undoes
// leetspeak inside it: "P@ssw0rd2024!" becomes "password".
func passwordCore(lower string) string {
	lower = strings.NewReplacer("@", "a", "$", "s").Replace(lower)
	lower = strings.TrimFunc(lower, func(r rune) bool { return r < 'a' || r > 'z' })
	return strings.Map(func(r rune) rune {
		if r < 'a' || r > 'z' {
			return -1
		}
		return r
	}, leet.Replace(lower))
}

var commonPasswordWords = func() map[string]bool {
	words := strings.Fields(`
password passwort passwd passw pass word passcode passphrase mypassword newpassword oldpassword
thepassword yourpassword secretpassword qwerty qwertz azerty qwertyuiop qwertyui qwertyu asdf asdfgh
asdfghjk asdfghjkl zxcv zxcvb zxcvbn zxcvbnm qazwsx qazwsxedc qwerasdf asdfqwer qwerasdfzxcv qweasd
qweasdzxc qwe asd zxc abc abcd abcde abcdef abcdefg abcdefgh abcdefghi abcdefghij letmein letmeinnow
welcome welcomeback welcomehome hello helloworld hellothere hi admin administrator root superuser
sysadmin login logon user username guest test testing tester demo default changeme change temp
temporary secret topsecret supersecret private master masterkey access opensesame trustno trustnoone
trustme iloveyou loveyou iloveu love lovely lover loveme princess prince queen king angel angels baby
babygirl babyboy sweetheart sweetie honey darling sunshine shadow dragon monkey tiger lion eagle falcon
wolf bear panther cobra phoenix football baseball basketball soccer hockey golf tennis cricket rugby
superman batman spiderman ironman starwars startrek pokemon pikachu naruto minecraft fortnite freedom
whatever nothing something anything everything computer internet google facebook twitter instagram
youtube amazon microsoft apple samsung iphone android windows linux linkedin indeed glassdoor
ziprecruiter monster seek xing workday greenhouse lever icims taleo smartrecruiters jobvite job jobs
jobsearch jobhunt jobhunting career careers resume cv apply applynow application applications hiring
recruiter recruiting employer employment portal account myaccount work worker office company business
summer winter spring autumn fall january february march april may june july august september october
november december monday tuesday wednesday thursday friday saturday sunday michael jennifer jordan
hunter ranger buster thomas robert daniel charlie andrew matthew jessica ashley amanda joshua david
james john william richard joseph christopher anthony nicole michelle sarah emily maria jasmine maggie
bailey tigger buddy max molly lucky rocky killer ninja pirate hacker jesus christ god blessed faith
heaven family mother father mommy daddy brother sister friends friend money cash rich dollar happy
smile crazy cool awesome flower cheese pepper ginger cookie chocolate banana orange cherry strawberry
purple yellow silver golden diamond black white red blue green newyork london chicago america canada
england australia india germany berlin paris toronto sydney melbourne dubai mumbai
`)
	out := make(map[string]bool, len(words))
	for _, w := range words {
		out[w] = true
	}
	return out
}()

type passwordRevealLimiter struct {
	sync.Mutex
	seen map[string][]time.Time
}

func newPasswordRevealLimiter() *passwordRevealLimiter {
	return &passwordRevealLimiter{seen: map[string][]time.Time{}}
}

func (h *Handler) passwordRevealLimiter() *passwordRevealLimiter {
	if h == nil {
		return newPasswordRevealLimiter()
	}
	h.bgMu.Lock()
	defer h.bgMu.Unlock()
	if h.passwordReveals == nil {
		h.passwordReveals = newPasswordRevealLimiter()
	}
	return h.passwordReveals
}

// allow counts one reveal for the profile in a sliding window held in this
// process; when refused it returns how long until the next one.
func (l *passwordRevealLimiter) allow(profileID string, now time.Time) (bool, time.Duration) {
	l.Lock()
	defer l.Unlock()
	if len(l.seen) > 10000 {
		for id, times := range l.seen {
			if len(times) == 0 || now.Sub(times[len(times)-1]) >= aiApplyRevealWindow {
				delete(l.seen, id)
			}
		}
	}
	recent := l.seen[profileID][:0]
	for _, at := range l.seen[profileID] {
		if now.Sub(at) < aiApplyRevealWindow {
			recent = append(recent, at)
		}
	}
	if len(recent) >= aiApplyRevealLimit {
		l.seen[profileID] = recent
		return false, aiApplyRevealWindow - now.Sub(recent[0])
	}
	l.seen[profileID] = append(recent, now)
	return true, 0
}

// takePasswordReveal spends one of the profile's reveals, or audits the
// refusal and writes 429.
func (h *Handler) takePasswordReveal(w http.ResponseWriter, r *http.Request, profileID string) bool {
	ok, wait := h.passwordRevealLimiter().allow(profileID, time.Now())
	if ok {
		return true
	}
	auditPasswordReveal(r.Context(), profileID, "", false, "rate-limited")
	w.Header().Set("Retry-After", strconv.Itoa(max(1, int(wait.Seconds()))))
	httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "Too many password reveals. Try again later.")
	return false
}

// auditPasswordReveal records who read which saved password back, never the
// password itself.
func auditPasswordReveal(ctx context.Context, profileID, siteKey string, ok bool, reason string) {
	telemetry.Event(ctx, "ai_apply.password.reveal", "profileId", profileID, "siteKey", siteKey, "ok", ok, "reason", reason)
}
