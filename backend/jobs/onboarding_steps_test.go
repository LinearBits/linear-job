package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

type onboardingStepsStore struct {
	Store
	vault      *ApplicantProfile
	vaultErr   error
	devices    []ExtensionDevice
	devicesErr error
}

func (s *onboardingStepsStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return ApplyPreferences{}, nil
}

func (s *onboardingStepsStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	return s.vault, s.vaultErr
}

func (s *onboardingStepsStore) ListExtensionDevices(context.Context, string) ([]ExtensionDevice, error) {
	return s.devices, s.devicesErr
}

func boolRef(v bool) *bool { return &v }

func TestMissingVaultEssentials(t *testing.T) {
	cases := []struct {
		name  string
		vault *ApplicantProfile
		want  []string
	}{
		{"no vault yet", nil, []string{"workAuthorized", "needsSponsorship", "phone", "location"}},
		{"blank vault", &ApplicantProfile{Phone: "  ", Location: " "}, []string{"workAuthorized", "needsSponsorship", "phone", "location"}},
		{"no is an answer", &ApplicantProfile{WorkAuthorized: boolRef(false), NeedsSponsorship: boolRef(false), Phone: "+1 555 0100", Location: "Austin, TX"}, []string{}},
		{"a city stands in for the location", &ApplicantProfile{WorkAuthorized: boolRef(true), City: "Lisbon"}, []string{"needsSponsorship", "phone"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := missingVaultEssentials(tc.vault); !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("missing = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestCompanionPairedNeedsAUsedLiveKey(t *testing.T) {
	now := time.Date(2026, 12, 15, 12, 0, 0, 0, time.UTC)
	used := now.Add(-time.Hour)
	cases := []struct {
		name    string
		devices []ExtensionDevice
		err     error
		want    bool
	}{
		{"no keys", nil, nil, false},
		{"a key never used", []ExtensionDevice{{ExpiresAt: now.Add(time.Hour)}}, nil, false},
		{"a used key that expired", []ExtensionDevice{{LastUsedAt: &used, ExpiresAt: now.Add(-time.Minute)}}, nil, false},
		{"a used live key", []ExtensionDevice{{ExpiresAt: now.Add(time.Hour)}, {LastUsedAt: &used, ExpiresAt: now.Add(time.Hour)}}, nil, true},
		{"the read failed", []ExtensionDevice{{LastUsedAt: &used, ExpiresAt: now.Add(time.Hour)}}, errors.New("down"), false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			h := newTestHandler(&onboardingStepsStore{devices: tc.devices, devicesErr: tc.err}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
			if got := h.companionPaired(context.Background(), testProfileID, now); got != tc.want {
				t.Fatalf("companionPaired = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestSetupStatusReportsVaultEssentialsCompanionAndSteps(t *testing.T) {
	used := time.Now().Add(-time.Minute)
	store := &onboardingStepsStore{
		vault:   &ApplicantProfile{WorkAuthorized: boolRef(true), Location: "Austin, TX"},
		devices: []ExtensionDevice{{LastUsedAt: &used, ExpiresAt: time.Now().Add(time.Hour)}},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/setup-status", nil))
	if res.Code != http.StatusOK {
		t.Fatalf("setup-status = %d: %s", res.Code, res.Body)
	}
	var body struct {
		Status struct {
			Vault        bool     `json:"vault"`
			VaultMissing []string `json:"vaultMissing"`
			Companion    bool     `json:"companion"`
			Steps        []struct {
				ID   string `json:"id"`
				Done bool   `json:"done"`
			} `json:"steps"`
		} `json:"status"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	st := body.Status
	if st.Vault || !reflect.DeepEqual(st.VaultMissing, []string{"needsSponsorship", "phone"}) || !st.Companion {
		t.Fatalf("status = %+v, want vault missing sponsorship and phone, companion paired", st)
	}
	var ids []string
	for _, step := range st.Steps {
		ids = append(ids, step.ID)
		if step.ID == "companion" && !step.Done || step.ID == "vault" && step.Done {
			t.Fatalf("step %s done = %v", step.ID, step.Done)
		}
	}
	if !reflect.DeepEqual(ids, []string{"resume", "preferences", "vault", "matching", "companion", "kit"}) {
		t.Fatalf("steps = %v", ids)
	}

	store.vault.NeedsSponsorship, store.vault.Phone = boolRef(false), "+1 555 0100"
	store.devices = nil
	status := h.setupStatus(context.Background(), proProfile())
	if status["vault"] != true || len(status["vaultMissing"].([]string)) != 0 || status["companion"] != false {
		t.Fatalf("status = %v, want vault done and no companion", status)
	}
}

func TestSetupStatusKeepsEveryEssentialMissingWhenTheVaultCannotBeRead(t *testing.T) {
	h := newTestHandler(&onboardingStepsStore{vaultErr: errors.New("down")}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	status := h.setupStatus(context.Background(), proProfile())
	if status["vault"] != false || !reflect.DeepEqual(status["vaultMissing"], vaultEssentials) {
		t.Fatalf("status = %v", status)
	}
}

func TestSetupStatusToolDescribesEveryStep(t *testing.T) {
	for _, tool := range (&Handler{}).mcpTools(context.Background(), nil) {
		if tool.Name != "get_setup_status" {
			continue
		}
		for _, step := range []string{"résumé", "preferences", "vault", "matching", "Job Companion", "kit"} {
			if !strings.Contains(tool.Description, step) {
				t.Errorf("get_setup_status description %q does not mention %q", tool.Description, step)
			}
		}
		return
	}
	t.Fatal("get_setup_status is not an MCP tool")
}
