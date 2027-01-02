package jobs

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"sync"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	"github.com/LinearBits/linear-job/access"
)

var featureSlugRe = regexp.MustCompile(`^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$`)

// FeatureDescriptor summarizes one registered Jobs feature module for live
// capability discovery across Web, Job Companion, and MCP assistants.
type FeatureDescriptor struct {
	Name        string                     `json:"name"`
	Category    string                     `json:"category"`
	Summary     string                     `json:"summary"`
	Flag        jobcontract.FeatureFlagKey `json:"flag,omitempty"`
	Enabled     bool                       `json:"enabled"`
	Ready       bool                       `json:"ready"`
	Routes      []string                   `json:"routes"`
	WorkspaceID string                     `json:"workspaceId,omitempty"`
}

// FeatureModule is the canonical Open/Closed extension contract for Linear Jobs
// backend capabilities. New capabilities register once without modifying core
// route tables or switch statements.
type FeatureModule interface {
	Name() string
	Category() string
	Summary() string
	WorkspaceID() string
	Flag() jobcontract.FeatureFlagKey
	Routes() []string
	Register(h *Handler, mux access.Router)
}

// HealthCheckFeature is an optional narrow trait for modules that inspect live
// dependency or store readiness.
type HealthCheckFeature interface {
	FeatureModule
	IsReady(ctx context.Context, h *Handler) bool
}

// MCPFeatureContributor is an optional narrow trait for modules that expose
// assistant tools through LinearBits MCP.
type MCPFeatureContributor interface {
	FeatureModule
	MCPTools(ctx context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool
}

// StaticFeatureModule provides a zero-boilerplate declarative FeatureModule
// implementation for cohesive domain modules.
type StaticFeatureModule struct {
	ID          string
	Group       string
	Description string
	Workspace   string
	ModuleFlag  jobcontract.FeatureFlagKey
	Endpoints   []string
	Mount       func(h *Handler, mux access.Router)
	ReadyFn     func(ctx context.Context, h *Handler) bool
	ToolsFn     func(ctx context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool
}

func (m StaticFeatureModule) Name() string                     { return m.ID }
func (m StaticFeatureModule) Category() string                 { return m.Group }
func (m StaticFeatureModule) Summary() string                  { return m.Description }
func (m StaticFeatureModule) WorkspaceID() string              { return m.Workspace }
func (m StaticFeatureModule) Flag() jobcontract.FeatureFlagKey { return m.ModuleFlag }
func (m StaticFeatureModule) Routes() []string                 { return append([]string(nil), m.Endpoints...) }
func (m StaticFeatureModule) Register(h *Handler, mux access.Router) {
	if m.Mount != nil {
		m.Mount(h, mux)
	}
}
func (m StaticFeatureModule) IsReady(ctx context.Context, h *Handler) bool {
	if m.ReadyFn != nil {
		return m.ReadyFn(ctx, h)
	}
	return h != nil && h.repo != nil
}
func (m StaticFeatureModule) MCPTools(ctx context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
	if m.ToolsFn == nil {
		return nil
	}
	return m.ToolsFn(ctx, h, p)
}

// FeatureRegistry manages registered Jobs feature modules deterministically.
type FeatureRegistry struct {
	mu      sync.RWMutex
	modules map[string]FeatureModule
}

// NewFeatureRegistry creates an empty FeatureRegistry.
func NewFeatureRegistry() *FeatureRegistry {
	return &FeatureRegistry{modules: map[string]FeatureModule{}}
}

// Register validates a module's slug name and registers it, panicking on
// invalid names, nil modules, or duplicate registrations (fail fast at boot).
func (r *FeatureRegistry) Register(mod FeatureModule) {
	if mod == nil {
		panic("jobs feature registry: nil module")
	}
	name := mod.Name()
	if !featureSlugRe.MatchString(name) {
		panic(fmt.Sprintf("jobs feature registry: invalid module name %q", name))
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, dup := r.modules[name]; dup {
		panic(fmt.Sprintf("jobs feature registry: duplicate module %q", name))
	}
	r.modules[name] = mod
}

// Names returns all registered module slugs in deterministic alphabetical order.
func (r *FeatureRegistry) Names() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	names := make([]string, 0, len(r.modules))
	for k := range r.modules {
		names = append(names, k)
	}
	sort.Strings(names)
	return names
}

// Modules returns all registered modules sorted deterministically by name.
func (r *FeatureRegistry) Modules() []FeatureModule {
	r.mu.RLock()
	defer r.mu.RUnlock()
	names := make([]string, 0, len(r.modules))
	for k := range r.modules {
		names = append(names, k)
	}
	sort.Strings(names)
	out := make([]FeatureModule, 0, len(names))
	for _, k := range names {
		out = append(out, r.modules[k])
	}
	return out
}

// MountAll registers every module's HTTP routes onto mux in deterministic order.
func (r *FeatureRegistry) MountAll(h *Handler, mux access.Router) {
	for _, mod := range r.Modules() {
		mod.Register(h, mux)
	}
}

// CollectMCPTools collects all optional MCP tools from enabled registered modules,
// enforcing nil-profile safety and translating mcpUserError consistently.
func (r *FeatureRegistry) CollectMCPTools(ctx context.Context, h *Handler, p *jobcontract.Profile) []mcp.Tool {
	var tools []mcp.Tool
	for _, mod := range r.Modules() {
		if flag := mod.Flag(); flag != "" && !h.mcpEnabled(ctx, flag) {
			continue
		}
		if contributor, ok := mod.(MCPFeatureContributor); ok {
			for _, t := range contributor.MCPTools(ctx, h, p) {
				run := t.Run
				t.Run = func(runCtx context.Context, args map[string]any) (any, error) {
					if p == nil {
						return nil, mcp.UserError("Sign in required.")
					}
					if run == nil {
						return nil, mcp.UserError("Tool unavailable.")
					}
					out, err := run(runCtx, args)
					var userErr mcpUserError
					if errors.As(err, &userErr) {
						return nil, mcp.UserError(userErr.Error())
					}
					return out, err
				}
				tools = append(tools, t)
			}
		}
	}
	return tools
}

// Describe builds the live capability catalog for GET /api/jobs/capabilities.
func (r *FeatureRegistry) Describe(ctx context.Context, h *Handler) []FeatureDescriptor {
	mods := r.Modules()
	out := make([]FeatureDescriptor, 0, len(mods))
	for _, mod := range mods {
		flag := mod.Flag()
		enabled := true
		if flag != "" {
			enabled = h.mcpEnabled(ctx, flag)
		}
		ready := h != nil && h.repo != nil
		if hc, ok := mod.(HealthCheckFeature); ok {
			ready = hc.IsReady(ctx, h)
		}
		out = append(out, FeatureDescriptor{
			Name:        mod.Name(),
			Category:    mod.Category(),
			Summary:     mod.Summary(),
			Flag:        flag,
			Enabled:     enabled,
			Ready:       ready,
			Routes:      mod.Routes(),
			WorkspaceID: mod.WorkspaceID(),
		})
	}
	return out
}

// defaultFeatureRegistry holds all built-in elastic Jobs feature modules.
var defaultFeatureRegistry = NewFeatureRegistry()

// RegisterFeatureModule adds a built-in elastic feature module to the default
// Jobs registry (invoked from each module's init() so core never enumerates them).
func RegisterFeatureModule(mod FeatureModule) {
	defaultFeatureRegistry.Register(mod)
}

func (h *Handler) featureRegistry() *FeatureRegistry {
	return defaultFeatureRegistry
}

// registerElasticModules mounts the capability discovery route and every
// registered FeatureModule onto mux.
func (h *Handler) registerElasticModules(mux access.Router) {
	mux.HandleFunc("GET /api/jobs/capabilities", h.handleCapabilities)
	h.featureRegistry().MountAll(h, mux)
}

// CapabilitiesResponse is returned by GET /api/jobs/capabilities.
type CapabilitiesResponse struct {
	Version        string              `json:"version"`
	ModuleCount    int                 `json:"moduleCount"`
	EnabledCount   int                 `json:"enabledCount"`
	ATSAdapterSize int                 `json:"atsAdapterCount"`
	Readiness      CapabilitiesHealth  `json:"readiness"`
	Modules        []FeatureDescriptor `json:"modules"`
}

// CapabilitiesHealth reports lightweight service-level readiness signals.
type CapabilitiesHealth struct {
	Database     bool `json:"database"`
	Mail         bool `json:"mail"`
	AI           bool `json:"ai"`
	ResumeSource bool `json:"resumeSource"`
	Extension    bool `json:"extension"`
}

func (h *Handler) handleCapabilities(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	modules := h.featureRegistry().Describe(ctx, h)
	enabled := 0
	for _, m := range modules {
		if m.Enabled {
			enabled++
		}
	}
	aiReady := h.ai != nil
	extConnected := false
	if p != nil && !p.IsAnonymous {
		if client, err := h.resolveAllowedAI(ctx, p); err == nil && client != nil {
			aiReady = true
		}
		extConnected = h.extensionRunner(ctx, p.ID).Connected
	}
	writeNoStoreJSON(w, http.StatusOK, CapabilitiesResponse{
		Version:        "2027.01",
		ModuleCount:    len(modules),
		EnabledCount:   enabled,
		ATSAdapterSize: len(BuiltInATSAdapters()),
		Readiness: CapabilitiesHealth{
			Database:     h.repo != nil,
			Mail:         h.mail != nil && h.mail.Available(),
			AI:           aiReady,
			ResumeSource: h.resumes != nil,
			Extension:    extConnected,
		},
		Modules: modules,
	})
}
