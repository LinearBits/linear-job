package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (h *Handler) preferredExtensionResumeSelection(ctx context.Context, profileID string) (resumeID, variantID string, found bool, err error) {
	if h.resumes == nil {
		return "", "", false, nil
	}
	if h.repo != nil {
		p, perr := h.repo.GetApplicantProfile(ctx, profileID)
		if perr != nil {
			return "", "", false, perr
		}
		if p != nil && len(p.Extra) > 0 {
			var extra struct {
				ActiveResumeID        string `json:"activeResumeId"`
				ActiveResumeVariantID string `json:"activeResumeVariantId"`
			}
			if uerr := json.Unmarshal(p.Extra, &extra); uerr != nil {
				slog.WarnContext(ctx, "jobs: extension resume preference extra json unreadable", "profile_id", profileID, "error", uerr)
			} else if prefResume := strings.TrimSpace(extra.ActiveResumeID); prefResume != "" {
				if _, uerr := database.ParseUUID(prefResume); uerr == nil {
					_, ok, rerr := h.resumes.ResumeMappingForOwner(ctx, prefResume, profileID)
					if rerr != nil {
						return "", "", false, rerr
					}
					if ok {
						validVariant, verr := h.validPreferredVariant(ctx, profileID, prefResume, strings.TrimSpace(extra.ActiveResumeVariantID))
						if verr != nil {
							return "", "", false, verr
						}
						return prefResume, validVariant, true, nil
					}
				}
			}
		}
	}
	latestID, ok, lerr := h.resumes.LatestResumeIDForOwner(ctx, profileID)
	if lerr != nil || !ok || latestID == "" {
		return "", "", false, lerr
	}
	return latestID, "", true, nil
}

func (h *Handler) validPreferredVariant(ctx context.Context, profileID, prefResume, prefVariant string) (string, error) {
	if prefVariant == "" {
		return "", nil
	}
	if _, err := database.ParseUUID(prefVariant); err != nil {
		return "", nil //nolint:nilerr // malformed stored variant ID is treated as unset
	}
	parentID, checked, parentFound, err := h.variantParentResumeID(ctx, prefVariant, profileID)
	if err != nil {
		return "", err
	}
	if checked {
		if parentFound && parentID == prefResume {
			return prefVariant, nil
		}
		return "", nil
	}
	owned, err := h.resumes.ResumeVariantOwnedBy(ctx, prefVariant, profileID)
	if err != nil {
		return "", err
	}
	if owned {
		return prefVariant, nil
	}
	return "", nil
}
