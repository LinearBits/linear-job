package resume

import (
	"context"

	"github.com/LinearBits/linear-bits/shared/resumekit"
)

// The résumé file service's wire contract and transport (error envelope,
// format catalog and extract calls) live in shared/resumekit, which Pad's
// interview résumé panel uses too. Jobs only extracts text through it:
// reading a résumé is the owner's LLM's job.

var errPythonParserNotConfigured = resumekit.ErrPythonParserNotConfigured

type (
	PythonServiceError  = resumekit.PythonServiceError
	PythonExtractResult = resumekit.PythonExtractResult
	PythonFileFormat    = resumekit.PythonFileFormat
	PythonFormatCatalog = resumekit.PythonFormatCatalog
)

// PythonParserClient extracts text from uploaded résumé files.
type PythonParserClient struct {
	svc *resumekit.PythonService
}

func NewPythonParserClientFromEnv() *PythonParserClient {
	return &PythonParserClient{svc: resumekit.NewPythonServiceFromEnv()}
}

func (c *PythonParserClient) Available() bool {
	return c != nil && c.svc.Available()
}

// ListFormats returns the service's declared intake surface. Callers clamp the
// advertised sizes to their own ceiling before showing them to a user.
func (c *PythonParserClient) ListFormats(ctx context.Context) (PythonFormatCatalog, error) {
	if !c.Available() {
		return PythonFormatCatalog{}, errPythonParserNotConfigured
	}
	return c.svc.ListFormats(ctx)
}

// Extract runs the service's hardened multi-format extractor.
func (c *PythonParserClient) Extract(
	ctx context.Context, filename, contentType string, data []byte,
) (PythonExtractResult, error) {
	if !c.Available() {
		return PythonExtractResult{}, errPythonParserNotConfigured
	}
	return c.svc.Extract(ctx, filename, contentType, data)
}
