package jobs

import (
	"context"
	"encoding/json"
	"reflect"
	"slices"
	"strings"
)

// profilePatchStore writes only the named fields of the applicant profile or
// the apply preferences, so two saves of different fields both land. Handler
// fakes may leave it out and get a plain read-then-write.
type profilePatchStore interface {
	PatchApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile, fields []string) (ApplicantProfile, error)
	PatchApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences, fields []string) (ApplyPreferences, error)
	SetApplicantProfileExtra(ctx context.Context, profileID string, set map[string]string, remove []string) error
}

func (h *Handler) patchApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile, fields []string) (ApplicantProfile, error) {
	if store, ok := h.repo.(profilePatchStore); ok {
		return store.PatchApplicantProfile(ctx, profileID, in, fields)
	}
	stored, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil {
		return ApplicantProfile{}, err
	}
	merged := ApplicantProfile{}
	if stored != nil {
		merged = *stored
	}
	copyJSONFields(&merged, in, fields)
	return h.repo.UpsertApplicantProfile(ctx, profileID, merged)
}

func (h *Handler) patchApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences, fields []string) (ApplyPreferences, error) {
	if store, ok := h.repo.(profilePatchStore); ok {
		return store.PatchApplyPreferences(ctx, profileID, in, fields)
	}
	merged, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return ApplyPreferences{}, err
	}
	copyJSONFields(&merged, in, fields)
	return h.repo.UpsertApplyPreferences(ctx, profileID, merged)
}

func (h *Handler) setApplicantProfileExtra(ctx context.Context, profileID string, set map[string]string, remove []string) error {
	if store, ok := h.repo.(profilePatchStore); ok {
		return store.SetApplicantProfileExtra(ctx, profileID, set, remove)
	}
	stored, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil {
		return err
	}
	merged := ApplicantProfile{}
	if stored != nil {
		merged = *stored
	}
	extra := map[string]any{}
	if len(merged.Extra) > 0 {
		_ = json.Unmarshal(merged.Extra, &extra)
	}
	if extra == nil {
		extra = map[string]any{}
	}
	for _, key := range remove {
		delete(extra, key)
	}
	for key, value := range set {
		extra[key] = value
	}
	if merged.Extra, err = json.Marshal(extra); err != nil {
		return err
	}
	_, err = h.repo.UpsertApplicantProfile(ctx, profileID, merged)
	return err
}

// coupledProfileFields are validated and normalized together, so sending one
// writes the others: the start mode decides the date, the GPA its scale.
var coupledProfileFields = [][]string{{"startMode", "startDate"}, {"gpa", "gpaScale"}}

// profileWriteFields is what a profile PUT writes: the fields it sent, with
// their coupled fields.
func profileWriteFields(sent map[string]json.RawMessage) []string {
	fields := make([]string, 0, len(sent)+2)
	for key := range sent {
		fields = append(fields, key)
	}
	for _, group := range coupledProfileFields {
		if slices.ContainsFunc(group, func(key string) bool { _, ok := sent[key]; return ok }) {
			for _, key := range group {
				if _, ok := sent[key]; !ok {
					fields = append(fields, key)
				}
			}
		}
	}
	return fields
}

// copyJSONFields copies onto dst the fields of src whose JSON names are listed.
func copyJSONFields[T any](dst *T, src T, names []string) {
	want := make(map[string]bool, len(names))
	for _, name := range names {
		want[name] = true
	}
	to, from := reflect.ValueOf(dst).Elem(), reflect.ValueOf(src)
	for i := range to.NumField() {
		name, _, _ := strings.Cut(to.Type().Field(i).Tag.Get("json"), ",")
		if want[name] && to.Field(i).CanSet() {
			to.Field(i).Set(from.Field(i))
		}
	}
}
