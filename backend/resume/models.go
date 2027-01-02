package resume

import (
	"encoding/json"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// Resume is a user-uploaded resume with structured mapping.
type Resume struct {
	ID               string          `json:"id"`
	OwnerProfileID   string          `json:"ownerProfileId,omitempty"`
	Title            string          `json:"title"`
	OriginalFilename string          `json:"originalFilename"`
	ContentType      string          `json:"contentType"`
	RawText          string          `json:"rawText,omitempty"`
	Mapping          json.RawMessage `json:"mapping"`
	IsPublic         bool            `json:"isPublic"`
	FileSizeBytes    int             `json:"fileSizeBytes"`
	FileSHA256       string          `json:"fileSha256,omitempty"`
	ParseStatus      string          `json:"parseStatus"`
	ParseMode        string          `json:"parseMode"`
	ParseError       string          `json:"parseError,omitempty"`
	// ParseDiagnostics is owner-only provenance for Mapping. handleGetResume
	// clears it for non-owners in the same block that strips RawText.
	ParseDiagnostics *ResumeParseDiagnostics `json:"parseDiagnostics,omitempty"`
	MappingVersion   int                     `json:"mappingVersion"`
	ChunkCount       int                     `json:"chunkCount"`
	SemanticReady    bool                    `json:"semanticReady"`
	ParsedAt         *time.Time              `json:"parsedAt,omitempty"`
	// ParseProposal is a finished background parse waiting for the owner to
	// accept or dismiss it; the stored Mapping is never replaced without that.
	// Owner-only, like RawText.
	ParseProposal *ResumeParseProposal `json:"parseProposal,omitempty"`
	CreatedAt     time.Time            `json:"createdAt"`
	UpdatedAt     time.Time            `json:"updatedAt"`
}

// ResumeParseProposal is what a parser read from the uploaded file, kept apart
// from the résumé until the owner reviews it.
type ResumeParseProposal struct {
	Mapping        json.RawMessage         `json:"mapping"`
	ParseMode      string                  `json:"parseMode"` // ai | basic (older rows may say python or hybrid)
	Diagnostics    *ResumeParseDiagnostics `json:"diagnostics"`
	ReviewReason   string                  `json:"reviewReason,omitempty"`
	BasedOnVersion int                     `json:"basedOnVersion"`
	CreatedAt      time.Time               `json:"createdAt"`
}

// ResumeSummary is a lightweight list row.
type ResumeSummary struct {
	ID               string `json:"id"`
	Title            string `json:"title"`
	OriginalFilename string `json:"originalFilename"`
	IsPublic         bool   `json:"isPublic"`
	FileSizeBytes    int    `json:"fileSizeBytes"`
	ParseStatus      string `json:"parseStatus"`
	ParseMode        string `json:"parseMode"`
	ParseError       string `json:"parseError,omitempty"`
	// ParseConfidence is the scalar projection of parse_diagnostics. The list
	// view needs a badge, not a diagnostics document per row.
	ParseConfidence float64 `json:"parseConfidence"`
	// HasParseProposal marks a finished parse waiting for review.
	HasParseProposal bool      `json:"hasParseProposal"`
	MappingVersion   int       `json:"mappingVersion"`
	ChunkCount       int       `json:"chunkCount"`
	SemanticReady    bool      `json:"semanticReady"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

// ResumeDirectoryEntry is a public resume row with owner info.
type ResumeDirectoryEntry struct {
	ID               string    `json:"id"`
	Title            string    `json:"title"`
	OriginalFilename string    `json:"originalFilename"`
	UpdatedAt        time.Time `json:"updatedAt"`
	// OwnerProfileID stays on the server: the directory says only whether an
	// entry is the viewer's own, so it never lists other people's account ids.
	OwnerProfileID   string `json:"-"`
	IsMine           bool   `json:"isMine"`
	OwnerDisplayName string `json:"ownerDisplayName"`
	OwnerAvatarSeed  string `json:"ownerAvatarSeed"`
}

// ResumeVariant is a saved customized resume. When tailored to a specific
// tracked job posting from the Hub, JobID/JobTitle/JobCompany link it back to
// that job (JobID is nil for plain focus/role variants).
type ResumeVariant struct {
	ID                   string          `json:"id"`
	ResumeID             string          `json:"resumeId"`
	OwnerProfileID       string          `json:"ownerProfileId"`
	Label                string          `json:"label"`
	Focus                string          `json:"focus"`
	TargetRole           string          `json:"targetRole"`
	Mode                 string          `json:"mode"`
	Mapping              json.RawMessage `json:"mapping"`
	JobID                *string         `json:"jobId,omitempty"`
	JobTitle             string          `json:"jobTitle,omitempty"`
	JobCompany           string          `json:"jobCompany,omitempty"`
	BaseMappingVersion   *int            `json:"baseMappingVersion,omitempty"`
	BaseContentHash      string          `json:"baseContentHash,omitempty"`
	Patch                json.RawMessage `json:"patch,omitempty"`
	TemplateID           string          `json:"templateId,omitempty"`
	Presentation         json.RawMessage `json:"presentation,omitempty"`
	SourceCacheKey       string          `json:"sourceCacheKey,omitempty"`
	Provider             string          `json:"provider,omitempty"`
	Model                string          `json:"model,omitempty"`
	IsMaterializedLegacy bool            `json:"isMaterializedLegacy,omitempty"`
	InheritsTemplate     bool            `json:"inheritsTemplate"`
	BaseChanged          bool            `json:"baseChanged,omitempty"`
	CreatedAt            time.Time       `json:"createdAt"`
}

// VariantMeta carries optional delta-storage, cache-provenance, and template
// override fields when creating a resume variant.
type VariantMeta struct {
	BaseMappingVersion *int
	BaseContentHash    string
	BaseMapping        json.RawMessage
	Patch              json.RawMessage
	TemplateID         string
	Presentation       json.RawMessage
	SourceCacheKey     string
	Provider           string
	Model              string
	KeepFullLegacy     bool
}

// VariantJob is the optional job-posting link supplied when tailoring a resume
// to a specific tracked job. A zero-value (empty ID) means "no job link".
type VariantJob struct {
	ID      string
	Title   string
	Company string
}

// ResumeVariantExport is a tailored variant resolved for rendering: Mapping is
// the variant's OWN mapping, and ResumeTitle comes from the parent resume so the
// download can be named.
type ResumeVariantExport struct {
	ID          string
	ResumeID    string
	Label       string
	TargetRole  string
	Mode        string
	Mapping     json.RawMessage
	ResumeTitle string
}

func strPtrOrNil(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func timePtrOrNil(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}

func resumeFromCreate(row postgres.CreateResumeRow) Resume {
	return Resume{
		ID:               row.ID,
		OwnerProfileID:   row.OwnerProfileID,
		Title:            row.Title,
		OriginalFilename: row.OriginalFilename,
		ContentType:      row.ContentType,
		RawText:          row.RawText,
		Mapping:          json.RawMessage(row.Mapping),
		IsPublic:         row.IsPublic,
		FileSizeBytes:    int(row.FileSizeBytes),
		FileSHA256:       row.FileSha256,
		ParseStatus:      row.ParseStatus,
		ParseMode:        row.ParseMode,
		ParseError:       row.ParseError,
		ParseDiagnostics: decodeParseDiagnostics(row.ParseDiagnostics),
		MappingVersion:   int(row.MappingVersion),
		ParsedAt:         timePtrOrNil(database.PgTimestamptzTime(row.ParsedAt)),
		CreatedAt:        database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:        database.PgTimestamptzTime(row.UpdatedAt),
	}
}

func resumeFromGet(row postgres.GetResumeByIDRow) Resume {
	return Resume{
		ID:               row.ID,
		OwnerProfileID:   row.OwnerProfileID,
		Title:            row.Title,
		OriginalFilename: row.OriginalFilename,
		ContentType:      row.ContentType,
		RawText:          row.RawText,
		Mapping:          json.RawMessage(row.Mapping),
		IsPublic:         row.IsPublic,
		FileSizeBytes:    int(row.FileSizeBytes),
		FileSHA256:       row.FileSha256,
		ParseStatus:      row.ParseStatus,
		ParseMode:        row.ParseMode,
		ParseError:       row.ParseError,
		ParseDiagnostics: decodeParseDiagnostics(row.ParseDiagnostics),
		MappingVersion:   int(row.MappingVersion),
		ChunkCount:       int(row.ChunkCount),
		SemanticReady:    row.SemanticReady,
		ParsedAt:         timePtrOrNil(database.PgTimestamptzTime(row.ParsedAt)),
		ParseProposal:    decodeParseProposal(row.ParseProposal),
		CreatedAt:        database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:        database.PgTimestamptzTime(row.UpdatedAt),
	}
}

func resumeFromOwner(row postgres.GetResumeByIDForOwnerRow) Resume {
	return Resume{
		ID:               row.ID,
		OwnerProfileID:   row.OwnerProfileID,
		Title:            row.Title,
		OriginalFilename: row.OriginalFilename,
		ContentType:      row.ContentType,
		RawText:          row.RawText,
		Mapping:          json.RawMessage(row.Mapping),
		IsPublic:         row.IsPublic,
		FileSizeBytes:    int(row.FileSizeBytes),
		FileSHA256:       row.FileSha256,
		ParseStatus:      row.ParseStatus,
		ParseMode:        row.ParseMode,
		ParseError:       row.ParseError,
		ParseDiagnostics: decodeParseDiagnostics(row.ParseDiagnostics),
		MappingVersion:   int(row.MappingVersion),
		ChunkCount:       int(row.ChunkCount),
		SemanticReady:    row.SemanticReady,
		ParsedAt:         timePtrOrNil(database.PgTimestamptzTime(row.ParsedAt)),
		ParseProposal:    decodeParseProposal(row.ParseProposal),
		CreatedAt:        database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:        database.PgTimestamptzTime(row.UpdatedAt),
	}
}

func variantFromCreate(row postgres.CreateResumeVariantRow) ResumeVariant {
	var baseVer *int
	if row.BaseMappingVersion.Valid {
		v := int(row.BaseMappingVersion.Int32)
		baseVer = &v
	}
	var patch json.RawMessage
	if len(row.Patch) > 0 && string(row.Patch) != "null" {
		patch = json.RawMessage(row.Patch)
	}
	var pres json.RawMessage
	if len(row.Presentation) > 0 && string(row.Presentation) != "null" {
		pres = json.RawMessage(row.Presentation)
	}
	return ResumeVariant{
		ID:                   row.ID,
		ResumeID:             row.ResumeID,
		OwnerProfileID:       row.OwnerProfileID,
		Label:                row.Label,
		Focus:                row.Focus,
		TargetRole:           row.TargetRole,
		Mode:                 row.Mode,
		Mapping:              json.RawMessage(row.Mapping),
		JobID:                strPtrOrNil(database.PgUUIDString(row.JobID)),
		JobTitle:             row.JobTitle,
		JobCompany:           row.JobCompany,
		BaseMappingVersion:   baseVer,
		BaseContentHash:      row.BaseContentHash,
		Patch:                patch,
		TemplateID:           row.TemplateID,
		Presentation:         pres,
		SourceCacheKey:       row.SourceCacheKey,
		Provider:             row.Provider,
		Model:                row.Model,
		IsMaterializedLegacy: row.IsMaterializedLegacy,
		InheritsTemplate:     row.TemplateID == "" && len(pres) == 0,
		CreatedAt:            database.PgTimestamptzTime(row.CreatedAt),
	}
}
