package jobs

import (
	"context"
	"log/slog"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// applicationWriter is who wrote an application: the profile, the extension
// connection when the write came through one, and the application.changed
// source it reports.
type applicationWriter struct {
	ProfileID string
	TokenID   string
	Source    string
}

func extensionWriter(conn extensionConnection) applicationWriter {
	return applicationWriter{ProfileID: conn.ProfileID, TokenID: conn.ID, Source: ApplicationChangeSourceExtension}
}

// extensionAttributionStore records which extension connection wrote an
// application. Handler fakes may leave it out.
type extensionAttributionStore interface {
	RecordExtensionApplicationWrite(ctx context.Context, profileID, applicationID, tokenID string) error
	InsertExtensionApplicationEvent(ctx context.Context, applicationID, profileID, tokenID, kind, fromStatus, toStatus, note string) error
}

// extensionAttachTarget is the "Apply with Companion" application a capture
// attaches to: rawID when the profile owns it, else "" so normal matching runs.
func (h *Handler) extensionAttachTarget(ctx context.Context, profileID, rawID string) string {
	id := strings.TrimSpace(rawID)
	if _, err := database.ParseUUID(id); err != nil || h.repo == nil {
		return ""
	}
	app, err := h.repo.GetApplication(ctx, id, profileID)
	if err != nil || app == nil {
		return ""
	}
	return app.ID
}

func (h *Handler) recordApplicationWriter(ctx context.Context, writer applicationWriter, applicationID string) {
	store := h.storesView().extensionAttributionStore
	ok := store != nil
	if !ok || writer.TokenID == "" {
		return
	}
	if err := store.RecordExtensionApplicationWrite(ctx, writer.ProfileID, applicationID, writer.TokenID); err != nil {
		slog.WarnContext(ctx, "jobs: record extension application writer failed", "application", applicationID, "error", err)
	}
}

// recordWriterStageEvent is recordApplicationStageEvent that also names the
// extension connection behind the change.
func (h *Handler) recordWriterStageEvent(ctx context.Context, writer applicationWriter, applicationID, fromStatus, toStatus, note string) {
	store := h.storesView().extensionAttributionStore
	ok := store != nil
	if !ok || writer.TokenID == "" {
		h.recordApplicationStageEvent(ctx, applicationID, writer.ProfileID, "stage_change", fromStatus, toStatus, note)
		return
	}
	if err := store.InsertExtensionApplicationEvent(ctx, applicationID, writer.ProfileID, writer.TokenID, "stage_change", fromStatus, toStatus, note); err != nil {
		slog.DebugContext(ctx, "jobs: record extension timeline event failed", "application", applicationID, "error", err)
	}
}
