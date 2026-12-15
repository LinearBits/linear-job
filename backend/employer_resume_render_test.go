package jobhub

import (
	"bytes"
	"encoding/json"
	"testing"

	"github.com/LinearBits/linear-job/employer"
	"github.com/LinearBits/linear-job/resume"
)

func TestResumeRendererContractProducesPDF(t *testing.T) {
	var renderer employer.ResumeRenderer = resume.BuildResumePDF
	for name, raw := range map[string]string{
		"title-only": `{"contact":{"name":"Ada"},"summary":"","skills":[],"experience":[],"projects":[],"education":[]}`,
		"with-body":  `{"contact":{"name":"Ada"},"summary":"Backend engineer.","skills":["Go"],"experience":[]}`,
	} {
		t.Run(name, func(t *testing.T) {
			pdf, err := renderer(json.RawMessage(raw))
			if err != nil || !bytes.HasPrefix(pdf, []byte("%PDF")) {
				t.Fatalf("BuildResumePDF(%s): err=%v, bytes=%d", name, err, len(pdf))
			}
		})
	}
}
