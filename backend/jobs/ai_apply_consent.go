package jobs

import (
	"context"
	"time"
)

// aiApplyTermsVersion names the AI Apply terms a candidate agrees to by
// turning AI Apply on. Raising it records consent again at the next turn-on
// or settings save.
const aiApplyTermsVersion = "ai-apply-terms-2026-12"

const (
	aiApplyConsentSelf  = "self"
	aiApplyConsentAdmin = "admin"
)

// AIApplyConsent records when AI Apply was turned on, under which terms, and
// whether the member ("self") or an operator acting as them ("admin") did it.
type AIApplyConsent struct {
	At      time.Time `json:"at"`
	Version string    `json:"version"`
	Actor   string    `json:"actor"`
}

// aiApplyConsentStore is optional so handler fakes need not implement it.
type aiApplyConsentStore interface {
	RecordAIApplyConsent(ctx context.Context, profileID, version, actor string) (*AIApplyConsent, error)
}

type aiApplySettingsAndConsentStore interface {
	SaveAIApplySettingsWithConsent(ctx context.Context, profileID string, settings AIApplySettings, recordConsent bool, version, actor string) (AIApplySettings, error)
}

type aiApplyConsentRow struct {
	at      *time.Time
	version string
	actor   string
}

func (c aiApplyConsentRow) record() *AIApplyConsent {
	if c.at == nil || c.version == "" {
		return nil
	}
	return &AIApplyConsent{At: c.at.UTC(), Version: c.version, Actor: c.actor}
}

func aiApplyConsentActor(impersonating bool) string {
	if impersonating {
		return aiApplyConsentAdmin
	}
	return aiApplyConsentSelf
}

// recordAIApplyConsent records consent for settings with AI Apply on: always
// when wasEnabled is false (the save turns it on), otherwise only when no
// record exists for the current terms. AI Apply is on by default, so an
// account can be on with no record until its member saves the settings or
// queues an application (ensureAIApplyEnabled); both record it first.
func recordAIApplyConsent(ctx context.Context, store aiApplyStore, profileID string, wasEnabled bool, settings *AIApplySettings, actor string) error {
	if !settings.Enabled {
		return nil
	}
	if wasEnabled && settings.Consent != nil && settings.Consent.Version == aiApplyTermsVersion &&
		(settings.Consent.Actor == aiApplyConsentSelf || actor == aiApplyConsentAdmin) {
		return nil
	}
	consents, ok := store.(aiApplyConsentStore)
	if !ok {
		return nil
	}
	consent, err := consents.RecordAIApplyConsent(ctx, profileID, aiApplyTermsVersion, actor)
	if err != nil {
		return err
	}
	settings.Consent = consent
	return nil
}
