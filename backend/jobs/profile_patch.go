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

// preferenceEditStore changes the preferences from their stored value under a lock.
type preferenceEditStore interface {
	EditApplyPreferences(ctx context.Context, profileID string, edit func(*ApplyPreferences) (bool, error)) (ApplyPreferences, error)
}

func (h *Handler) patchApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile, fields []string) (ApplicantProfile, error) {
	if store := h.storesView().profilePatchStore; store != nil {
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
	storeVaultFields(&merged, fields)
	return h.repo.UpsertApplicantProfile(ctx, profileID, merged)
}

func (h *Handler) patchApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences, fields []string) (ApplyPreferences, error) {
	if store := h.storesView().profilePatchStore; store != nil {
		return store.PatchApplyPreferences(ctx, profileID, in, fields)
	}
	merged, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return ApplyPreferences{}, err
	}
	copyJSONFields(&merged, in, fields)
	return h.repo.UpsertApplyPreferences(ctx, profileID, merged)
}

func (h *Handler) editApplyPreferences(ctx context.Context, profileID string, edit func(*ApplyPreferences) (bool, error)) (ApplyPreferences, error) {
	if store := h.storesView().preferenceEditStore; store != nil {
		return store.EditApplyPreferences(ctx, profileID, edit)
	}
	stored, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return ApplyPreferences{}, err
	}
	if changed, err := edit(&stored); err != nil || !changed {
		return stored, err
	}
	return h.repo.UpsertApplyPreferences(ctx, profileID, stored)
}

func (h *Handler) setApplicantProfileExtra(ctx context.Context, profileID string, set map[string]string, remove []string) error {
	if store := h.storesView().profilePatchStore; store != nil {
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

// profileFillStore writes a field group only where the stored row still has
// its first field blank, deciding under the row lock, and merges keys into
// the profile's extra in one statement. Handler fakes may leave it out.
type profileFillStore interface {
	FillApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile, groups [][]string) ([]string, error)
	FillApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences, groups [][]string) ([]string, error)
	MergeApplicantProfileExtra(ctx context.Context, profileID string, values map[string]json.RawMessage) error
}

// fillApplyPreferences writes each group of in whose first field is blank on
// the stored preferences and returns those first fields.
func (h *Handler) fillApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences, groups [][]string) ([]string, error) {
	if store := h.storesView().profileFillStore; store != nil {
		return store.FillApplyPreferences(ctx, profileID, in, groups)
	}
	merged, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return nil, err
	}
	filled := fillBlankJSONFields(&merged, in, groups)
	if len(filled) > 0 {
		_, err = h.repo.UpsertApplyPreferences(ctx, profileID, merged)
	}
	return filled, err
}

// fillBlankJSONFields copies each group of src fields (JSON names) onto dst
// when dst's first field of the group is blank and src's is not, and returns
// the first names of the groups it copied.
func fillBlankJSONFields[T any](dst *T, src T, groups [][]string) []string {
	to, from := reflect.ValueOf(dst).Elem(), reflect.ValueOf(src)
	index := make(map[string]int, to.NumField())
	for i := range to.NumField() {
		name, _, _ := strings.Cut(to.Type().Field(i).Tag.Get("json"), ",")
		index[name] = i
	}
	var filled []string
	for _, group := range groups {
		first, ok := index[group[0]]
		if !ok || !blankValue(to.Field(first)) || blankValue(from.Field(first)) {
			continue
		}
		for _, name := range group {
			if i, ok := index[name]; ok && to.Field(i).CanSet() {
				to.Field(i).Set(from.Field(i))
			}
		}
		filled = append(filled, group[0])
	}
	return filled
}

func blankValue(v reflect.Value) bool {
	switch v.Kind() {
	case reflect.String:
		return strings.TrimSpace(v.String()) == ""
	case reflect.Slice, reflect.Map:
		return v.Len() == 0
	default:
		return v.IsZero()
	}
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

// saveResumeEnrichment fills the blank profile fields of groups from fills and
// stores the metadata built from what it filled under its extra key. The
// repository decides blankness under the row lock and merges the key in one
// statement, so a save made while enrichment ran is kept.
func (h *Handler) saveResumeEnrichment(ctx context.Context, profileID string, read, fills ApplicantProfile, groups [][]string, buildMeta func(filled []string) ResumeEnrichmentMetadata) (ApplicantProfile, error) {
	store := h.storesView().profileFillStore
	ok := store != nil
	if !ok {
		merged := read
		meta := buildMeta(fillBlankJSONFields(&merged, fills, groups))
		merged.Extra = writeResumeEnrichmentMetadata(merged.Extra, meta)
		return h.repo.UpsertApplicantProfile(ctx, profileID, merged)
	}
	var filled []string
	if len(groups) > 0 {
		var err error
		if filled, err = store.FillApplicantProfile(ctx, profileID, fills, groups); err != nil {
			return ApplicantProfile{}, err
		}
	}
	encoded, err := json.Marshal(buildMeta(filled))
	if err != nil {
		return ApplicantProfile{}, err
	}
	if err := store.MergeApplicantProfileExtra(ctx, profileID, map[string]json.RawMessage{resumeEnrichmentExtraKey: encoded}); err != nil {
		return ApplicantProfile{}, err
	}
	saved, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil || saved == nil {
		return ApplicantProfile{}, err
	}
	return *saved, nil
}

func writeResumeEnrichmentMetadata(extra json.RawMessage, meta ResumeEnrichmentMetadata) json.RawMessage {
	root := map[string]json.RawMessage{}
	if len(extra) > 0 {
		_ = json.Unmarshal(extra, &root)
	}
	if encoded, err := json.Marshal(meta); err == nil {
		root[resumeEnrichmentExtraKey] = encoded
	}
	if out, err := json.Marshal(root); err == nil {
		return out
	}
	return extra
}
