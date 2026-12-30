package jobhub

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/internal/privateworkspace"
)

const (
	workspaceURL    = "/api/jobs/private-workspace"
	testFileID      = "123456789abcdef0123456789abcdef0"
	testFileURL     = workspaceURL + "/files/" + testFileID
	testFileKey     = "private/jobs-workspace/v1/" + testFileID
	testManifestKey = "private/jobs-workspace/v1/manifest"
)

type workspaceStore struct {
	jobcontract.FileStore
	cfg     jobcontract.PrivateWorkspace
	objects map[string][]byte
	reads   []string
}

func (s *workspaceStore) Download(_ context.Context, key string) (io.ReadCloser, error) {
	s.reads = append(s.reads, key)
	data, ok := s.objects[key]
	if !ok {
		return nil, jobcontract.ErrFileNotFound
	}
	return io.NopCloser(bytes.NewReader(data)), nil
}

func verifiedWorkspaceProfile(source *jobcontract.Profile) *jobcontract.Profile {
	p := *source
	verified := time.Unix(1700000000, 0)
	p.Email, p.EmailVerifiedAt = " Example@example.org ", &verified
	return &p
}

func configureWorkspace() *workspaceStore {
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		panic(err)
	}
	s := &workspaceStore{objects: map[string][]byte{}}
	s.cfg = jobcontract.PrivateWorkspace{
		Email: " example@EXAMPLE.org ",
		Key:   base64.StdEncoding.EncodeToString(key),
		Store: s,
	}
	return s
}

func workspaceMux(auth jobcontract.Authenticator, store *workspaceStore, flags jobcontract.StaticGate) *http.ServeMux {
	hub := New(Deps{Auth: auth, PrivateWorkspace: store.cfg}, Config{})
	hub.SetFeatureGate(flags)
	mux := http.NewServeMux()
	hub.Register(mux)
	// Standard media storage must never enable or override the workspace.
	hub.SetFileStore(&workspaceStore{})
	return mux
}

func workspaceRequest(t *testing.T, mux *http.ServeMux, url string, headers http.Header, want int) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, url, nil)
	req.Header = headers.Clone()
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != want || res.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("%s status=%d cache=%q, want %d private, no-store", url, res.Code, res.Header().Get("Cache-Control"), want)
	}
	return res
}

func TestPrivateWorkspaceRejectsBeforeAnyStorageRead(t *testing.T) {
	asOwner := fakeAuth{p: verifiedWorkspaceProfile(owner)}
	invalid := func(change func(*jobcontract.Profile)) fakeAuth {
		p := verifiedWorkspaceProfile(admin)
		change(p)
		return fakeAuth{p: p}
	}
	for _, tc := range []struct {
		name    string
		auth    jobcontract.Authenticator
		headers http.Header
	}{
		{"no auth service", nil, nil},
		{"no impersonation support", struct{ jobcontract.Authenticator }{asOwner}, nil},
		{"missing session", fakeAuth{}, nil},
		{"other administrator", invalid(func(p *jobcontract.Profile) { p.Email = "other@example.org" }), nil},
		{"missing id", invalid(func(p *jobcontract.Profile) { p.ID = " " }), nil},
		{"missing verification", invalid(func(p *jobcontract.Profile) { p.EmailVerifiedAt = nil }), nil},
		{"zero verification", invalid(func(p *jobcontract.Profile) { p.EmailVerifiedAt = &time.Time{} }), nil},
		{"member", fakeAuth{p: verifiedWorkspaceProfile(learner)}, nil},
		{"support with legacy admin bit", invalid(func(p *jobcontract.Profile) { p.AdminRole = jobcontract.RoleSupport; p.IsAdmin = true }), nil},
		{"unknown role with legacy admin bit", invalid(func(p *jobcontract.Profile) { p.AdminRole = "unknown"; p.IsAdmin = true }), nil},
		{"suspended", invalid(func(p *jobcontract.Profile) { p.AccountStatus = "suspended" }), nil},
		{"anonymous", invalid(func(p *jobcontract.Profile) { p.IsAnonymous = true }), nil},
		{"impersonation", fakeAuth{p: asOwner.p, impersonating: true}, nil},
		{"extension bearer", asOwner, http.Header{"Authorization": {"Bearer ljx_example"}}},
		{"ambiguous authorization", asOwner, http.Header{"Authorization": {"", "Bearer opaque"}}},
		{"extension origin", asOwner, http.Header{"Origin": {"chrome-extension://example"}}},
		{"cross-site navigation", asOwner, http.Header{"Sec-Fetch-Site": {"cross-site"}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := configureWorkspace()
			for _, open := range []bool{true, false} {
				mux := workspaceMux(tc.auth, store, jobcontract.StaticGate{jobcontract.FlagJobsCustomers: open})
				probe := workspaceRequest(t, mux, workspaceURL+"/access", tc.headers, http.StatusOK)
				if strings.TrimSpace(probe.Body.String()) != `{"available":false}` {
					t.Fatal("private probe admitted a session")
				}
				for _, url := range []string{workspaceURL, testFileURL} {
					res := workspaceRequest(t, mux, url, tc.headers, http.StatusNotFound)
					var prob struct {
						Status int    `json:"status"`
						Detail string `json:"detail"`
						Error  string `json:"error"`
						Code   string `json:"code"`
					}
					if err := json.Unmarshal(res.Body.Bytes(), &prob); err != nil || prob.Status != http.StatusNotFound || prob.Detail != "not found" || prob.Error != "not found" || prob.Code != "not_found" {
						t.Fatalf("denial disclosed information: %s", res.Body.String())
					}
				}
				for _, operation := range []string{"seal", "open"} {
					requestDraft(t, mux, operation, "{}", tc.headers, http.StatusNotFound)
				}
				profile := owner.ID
				if session, ok := tc.auth.(fakeAuth); ok && session.p != nil {
					profile = session.p.ID
				}
				trackerRequestWithHeaders(t, mux, profile, privateQueueURL, "", tc.headers, http.StatusNotFound)
				trackerRequestWithHeaders(t, mux, profile, privateQueueURL, trackerBody(0, testTrackerState), tc.headers, http.StatusNotFound)
				trackerRequestWithHeaders(t, mux, profile, privateReminderURL, "", tc.headers, http.StatusNotFound)
			}
			if len(store.reads) != 0 {
				t.Fatal("unauthorized request read storage")
			}
		})
	}
}

func TestPrivateWorkspaceDisabled(t *testing.T) {
	for _, failure := range []string{"missing email", "bad key", "short key", "missing store", "jobs disabled"} {
		t.Run(failure, func(t *testing.T) {
			store := configureWorkspace()
			flags := jobcontract.StaticGate{}
			probeStatus, readStatus := http.StatusOK, http.StatusNotFound
			switch failure {
			case "missing email":
				store.cfg.Email = " "
			case "bad key":
				store.cfg.Key = "-"
			case "short key":
				store.cfg.Key = base64.StdEncoding.EncodeToString(make([]byte, 16))
			case "missing store":
				store.cfg.Store = nil
			case "jobs disabled":
				flags[jobcontract.FlagJobs] = false
				probeStatus, readStatus = http.StatusServiceUnavailable, http.StatusServiceUnavailable
			}
			mux := workspaceMux(fakeAuth{p: verifiedWorkspaceProfile(owner)}, store, flags)
			probe := workspaceRequest(t, mux, workspaceURL+"/access", nil, probeStatus)
			if probeStatus == http.StatusOK && strings.TrimSpace(probe.Body.String()) != `{"available":false}` {
				t.Fatal("availability must fail closed")
			}
			workspaceRequest(t, mux, workspaceURL, nil, readStatus)
			workspaceRequest(t, mux, testFileURL, nil, readStatus)
			if len(store.reads) != 0 {
				t.Fatal("disabled workspace read storage")
			}
		})
	}
}

// Match the external writer's wire format independently of the reader.
func (s *workspaceStore) seal(t *testing.T, key string, data []byte) []byte {
	t.Helper()
	raw, err := base64.StdEncoding.DecodeString(s.cfg.Key)
	if err != nil {
		t.Fatal(err)
	}
	block, err := aes.NewCipher(raw)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	nonce := make([]byte, 12)
	if _, err := rand.Read(nonce); err != nil {
		t.Fatal(err)
	}
	return gcm.Seal(nonce, nonce, data, []byte(key))
}

func workspaceManifest(t *testing.T, body []byte) []byte {
	t.Helper()
	file := privateworkspace.File{ID: testFileID, Path: "Folder/Document é.html", Size: int64(len(body)), SHA256: fmt.Sprintf("%x", sha256.Sum256(body))}
	data, err := json.Marshal(map[string]any{"version": 1, "files": []privateworkspace.File{file}, "notes": []string{"extra fields stay intact"}})
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestPrivateWorkspaceServesAuthenticatedObjects(t *testing.T) {
	for _, actor := range []*jobcontract.Profile{owner, admin} {
		store := configureWorkspace()
		mux := workspaceMux(fakeAuth{p: verifiedWorkspaceProfile(actor)}, store, jobcontract.StaticGate{jobcontract.FlagJobsCustomers: false})
		probe := workspaceRequest(t, mux, workspaceURL+"/access", nil, http.StatusOK)
		if strings.TrimSpace(probe.Body.String()) != `{"available":true}` || len(store.reads) > 0 {
			t.Fatal("probe must return availability without a read")
		}
		body := []byte("<script>never execute this</script>")
		meta := workspaceManifest(t, body)
		store.objects[testManifestKey] = store.seal(t, testManifestKey, meta)
		store.objects[testFileKey] = store.seal(t, testFileKey, body)
		res := workspaceRequest(t, mux, workspaceURL, nil, http.StatusOK)
		if !bytes.Equal(res.Body.Bytes(), meta) || !strings.HasPrefix(res.Header().Get("Content-Type"), "application/json") {
			t.Fatal("manifest mismatch")
		}
		res = workspaceRequest(t, mux, testFileURL, nil, http.StatusOK)
		kind, params, err := mime.ParseMediaType(res.Header().Get("Content-Disposition"))
		if err != nil || kind != "attachment" || params["filename"] != "Document é.html" || res.Header().Get("Content-Type") != "application/octet-stream" || res.Header().Get("X-Content-Type-Options") != "nosniff" || !strings.Contains(res.Header().Get("Content-Security-Policy"), "sandbox") {
			t.Fatal("unsafe download headers")
		}
		if !bytes.Equal(res.Body.Bytes(), body) || !slices.Equal(store.reads, []string{testManifestKey, testManifestKey, testFileKey}) {
			t.Fatal("download must verify the current index and preserve file bytes")
		}
		store.objects[testManifestKey] = store.seal(t, testManifestKey, []byte(`{"version":1,"files":[]}`))
		workspaceRequest(t, mux, testFileURL, nil, http.StatusNotFound)
		workspaceRequest(t, mux, workspaceURL+"/files/..%2Fmanifest", nil, http.StatusNotFound)
		if len(store.reads) != 4 || store.reads[3] != testManifestKey {
			t.Fatal("read removed file or invalid id")
		}
	}
}

func TestPrivateWorkspaceRejectsInvalidOrCorruptData(t *testing.T) {
	for _, failure := range []string{"missing index", "damaged index", "unknown version", "invalid JSON", "unbound index", "missing file", "wrong checksum", "wrong storage key", "wrong tag", "truncated", "trailing bytes"} {
		t.Run(failure, func(t *testing.T) {
			store := configureWorkspace()
			mux := workspaceMux(fakeAuth{p: verifiedWorkspaceProfile(owner)}, store, nil)
			body := []byte("sample file")
			manifest := workspaceManifest(t, body)
			store.objects[testManifestKey] = store.seal(t, testManifestKey, manifest)
			store.objects[testFileKey] = store.seal(t, testFileKey, body)
			switch failure {
			case "missing index":
				delete(store.objects, testManifestKey)
			case "damaged index":
				store.objects[testManifestKey][0] ^= 1
			case "unknown version":
				store.objects[testManifestKey] = store.seal(t, testManifestKey, []byte(`{"version":2,"files":[]}`))
			case "invalid JSON":
				store.objects[testManifestKey] = store.seal(t, testManifestKey, []byte("invalid"))
			case "unbound index":
				store.objects[testManifestKey] = store.seal(t, "", manifest)
			case "missing file":
				delete(store.objects, testFileKey)
			case "wrong checksum":
				store.objects[testFileKey] = store.seal(t, testFileKey, []byte("sample FILE"))
			case "wrong storage key":
				store.objects[testFileKey] = store.seal(t, "another-key", body)
			case "wrong tag":
				file := store.objects[testFileKey]
				file[len(file)-1] ^= 1
			case "truncated":
				store.objects[testFileKey] = store.objects[testFileKey][:8]
			case "trailing bytes":
				store.objects[testFileKey] = append(store.objects[testFileKey], 0)
			}
			res := workspaceRequest(t, mux, testFileURL, nil, http.StatusServiceUnavailable)
			if res.Header().Get("Content-Disposition") != "" || strings.Contains(res.Body.String(), "sample") || strings.Contains(res.Body.String(), "Document") {
				t.Fatal("released unverified content")
			}
		})
	}
}

func TestPrivateWorkspaceRechecksAdministratorOnEachRead(t *testing.T) {
	store := configureWorkspace()
	session := &fakeAuth{p: verifiedWorkspaceProfile(admin)}
	mux := workspaceMux(session, store, nil)
	probe := workspaceRequest(t, mux, workspaceURL+"/access", nil, http.StatusOK)
	if strings.TrimSpace(probe.Body.String()) != `{"available":true}` {
		t.Fatal("eligible account must see its own workspace")
	}
	session.impersonating = true
	workspaceRequest(t, mux, workspaceURL, nil, http.StatusNotFound)
	session.impersonating = false
	session.p.EmailVerifiedAt = nil
	workspaceRequest(t, mux, testFileURL, nil, http.StatusNotFound)
	if len(store.reads) != 0 {
		t.Fatal("an earlier probe must not authorize another request")
	}
}

func TestPrivateWorkspaceRejectsUnsafeIndex(t *testing.T) {
	file := privateworkspace.File{ID: testFileID, Path: "Sample.pdf", Size: 1, SHA256: strings.Repeat("a", 64)}
	invalid := func(change func(*privateworkspace.File)) []privateworkspace.File {
		f := file
		change(&f)
		return []privateworkspace.File{f}
	}
	for _, files := range [][]privateworkspace.File{
		{file, file},
		invalid(func(f *privateworkspace.File) { f.ID = "../manifest" }),
		invalid(func(f *privateworkspace.File) { f.Path = "../file" }),
		invalid(func(f *privateworkspace.File) { f.Size = -1 }),
		invalid(func(f *privateworkspace.File) { f.Size = privateworkspace.MaxFileSize + 1 }),
		invalid(func(f *privateworkspace.File) { f.SHA256 = strings.Repeat("x", 64) }),
	} {
		data, err := json.Marshal(map[string]any{"version": 1, "files": files})
		if err != nil {
			t.Fatal(err)
		}
		if _, ok := privateworkspace.ParseIndex(data); ok {
			t.Errorf("accepted invalid index: %v", files)
		}
	}
}
