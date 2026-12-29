package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"html"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/LinearBits/linear-job/internal/careersite"
)

const (
	companyLogoMaxBytes = 512 << 10
	companyLogoMaxSide  = 512
	companyLogoPrefix   = "public/jobs-logo-"
)

var logoLinkTag = regexp.MustCompile(`(?is)<link\s+([^>]+)>`)

type companyLogoStore interface {
	companyLogo(ctx context.Context, slug string) (name, domain, logo string, fresh bool, err error)
	claimCompanyLogo(ctx context.Context, slug string, company careersite.Company) (bool, error)
	saveCompanyLogo(ctx context.Context, slug, logo string) error
}

func (r *Repository) companyLogo(ctx context.Context, slug string) (name, domain, logo string, fresh bool, err error) {
	err = r.db.Pool().QueryRow(ctx, `
select name, domain, logo_url, coalesce(logo_next_attempt_at > now(), false)
  from jobs.jobtrace_companies where slug=$1`, slug).Scan(&name, &domain, &logo, &fresh)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", "", false, nil
	}
	return name, domain, logo, fresh, err
}

// A single request refreshes a company's icon. Keep the previous URL when
// an upstream site or storage is unavailable and retry the next day.
func (r *Repository) claimCompanyLogo(ctx context.Context, slug string, company careersite.Company) (bool, error) {
	tag, err := r.db.Pool().Exec(ctx, `
insert into jobs.jobtrace_companies as c
  (slug, name, domain, ats_provider, board_token, poll_enabled, auto_created, logo_next_attempt_at)
values ($1, $2, $3, 'manual', '', false, true, now() + interval '1 day')
on conflict (slug) do update set logo_next_attempt_at = excluded.logo_next_attempt_at
where c.logo_next_attempt_at is null or c.logo_next_attempt_at <= now()`, slug, company.Name, company.Domain)
	return tag.RowsAffected() == 1, err
}

func (r *Repository) saveCompanyLogo(ctx context.Context, slug, logo string) error {
	_, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_companies
set logo_url = $2, logo_source = 'jobs-logo', logo_fetched_at = now(), logo_next_attempt_at = now() + interval '30 days'
where slug = $1`, slug, logo)
	return err
}

// Captures can match a directory entry by name. Neither the request nor the
// listing's apply URL may supply the logo origin.
func companyLogoOrigin(slug, name string) (string, bool) {
	company, ok := careersite.Find(slug)
	if !ok && name != "" {
		if matches := careersite.SlugsOf([]string{name}); len(matches) == 1 {
			company, ok = careersite.Find(matches[0])
		}
	}
	if !ok || company.Domain == "" {
		return "", false
	}
	return company.Domain, true
}

func (h *Handler) handleCompanyLogo(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSession(w, r)
	if !ok {
		return
	}
	store, ok := h.repo.(companyLogoStore)
	if !ok || h.files == nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	slug := r.PathValue("slug")
	if len(slug) > 160 {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	ctx := r.Context()
	name, domain, logo, fresh, err := store.companyLogo(ctx, slug)
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if !fresh && !p.IsAnonymous {
		if domain == "" {
			domain, _ = companyLogoOrigin(slug, name)
		}
		if domain != "" && h.companyLogos.allow(p.ID, time.Now()) {
			company, found := careersite.Find(slug)
			if !found {
				company.Name = name
				company.Domain = domain
			}
			if claimed, err := store.claimCompanyLogo(ctx, slug, company); err == nil && claimed {
				if next, err := h.fetchCompanyLogo(ctx, domain); err == nil && store.saveCompanyLogo(ctx, slug, next) == nil {
					logo = next
				}
			}
		}
	}
	if logo == "" {
		w.Header().Set("Cache-Control", "private, max-age=60")
		w.WriteHeader(http.StatusNotFound)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=3600")
	if strings.HasPrefix(logo, "/"+companyLogoPrefix) && validCompanyLogoKey(strings.TrimPrefix(logo, "/")) {
		key := strings.TrimPrefix(logo, "/")
		body, err := h.files.Download(ctx, key)
		if err != nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		defer body.Close()
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = io.Copy(w, io.LimitReader(body, 2<<20))
		return
	}
	if validCompanyLogoURL(logo) {
		http.Redirect(w, r, logo, http.StatusTemporaryRedirect)
		return
	}
	w.WriteHeader(http.StatusNotFound)
}

func validCompanyLogoKey(key string) bool {
	digest, ok := strings.CutPrefix(key, companyLogoPrefix)
	if !ok || len(digest) != 68 || !strings.HasSuffix(digest, ".png") {
		return false
	}
	return strings.Trim(digest[:64], "0123456789abcdef") == ""
}

func validCompanyLogoURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	if u.IsAbs() {
		_, key, found := strings.Cut(u.Path, "/public/")
		return found && u.Scheme == "https" && isPublicApplyHost(u.Hostname()) && validCompanyLogoKey("public/"+key)
	}
	return u.Host == "" && strings.HasPrefix(u.Path, "/uploads/") && validCompanyLogoKey(strings.TrimPrefix(u.Path, "/uploads/"))
}

func (h *Handler) fetchCompanyLogo(ctx context.Context, domain string) (string, error) {
	origin, err := validatePreviewURL("https://" + domain + "/")
	if err != nil || origin.Host != domain || origin.Path != "/" {
		return "", errURLPreviewBlocked
	}
	client := h.urlPreviewClient
	if client == nil {
		client = newURLPreviewClient(nil)
	}
	// Keep the guarded DNS transport and limit redirects to the same employer.
	guarded := *client
	guarded.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= urlPreviewMaxHops || !sameLogoOrigin(origin, req.URL) {
			return http.ErrUseLastResponse
		}
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, urlPreviewTimeout)
	defer cancel()
	target := origin.ResolveReference(&url.URL{Path: "/favicon.ico"})
	if page, err := readLogoSource(ctx, &guarded, origin); err == nil {
		if icon := companyLogoLink(origin, page); icon != nil {
			target = icon
		}
	}
	contents, err := readLogoSource(ctx, &guarded, target)
	if err != nil {
		return "", err
	}
	pngData, err := sanitizeCompanyLogo(contents)
	if err != nil {
		return "", err
	}
	key := fmt.Sprintf("%s%x.png", companyLogoPrefix, sha256.Sum256(pngData))
	uploaded, err := h.files.Upload(ctx, key, bytes.NewReader(pngData), "image/png")
	if err != nil {
		return "", fmt.Errorf("upload company logo: %w", err)
	}
	if uploaded != "/"+key && (!validCompanyLogoURL(uploaded) || !strings.HasSuffix(uploaded, "/"+key)) {
		return "", errors.New("invalid company logo storage URL")
	}
	return uploaded, nil
}

func sameLogoOrigin(origin, target *url.URL) bool {
	return target.Scheme == "https" && target.User == nil && target.Port() == "" &&
		strings.EqualFold(strings.TrimPrefix(target.Hostname(), "www."), strings.TrimPrefix(origin.Hostname(), "www."))
}

func companyLogoLink(origin *url.URL, page []byte) *url.URL {
	for _, tag := range logoLinkTag.FindAllStringSubmatch(string(page), 64) {
		attrs := map[string]string{}
		for _, pair := range attrPairRe.FindAllStringSubmatch(tag[1], 12) {
			attrs[strings.ToLower(pair[1])] = html.UnescapeString(firstNonBlank(pair[2], pair[3], pair[4]))
		}
		rel := strings.Fields(strings.ToLower(attrs["rel"]))
		if !slices.Contains(rel, "icon") && !slices.Contains(rel, "apple-touch-icon") {
			continue
		}
		icon, err := origin.Parse(attrs["href"])
		if attrs["href"] != "" && err == nil && sameLogoOrigin(origin, icon) && !strings.HasSuffix(strings.ToLower(icon.Path), ".svg") {
			return icon
		}
	}
	return nil
}

func readLogoSource(ctx context.Context, client *http.Client, target *url.URL) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", urlPreviewUserAgent)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.ContentLength > companyLogoMaxBytes {
		return nil, errors.New("company logo unavailable")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, companyLogoMaxBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > companyLogoMaxBytes {
		return nil, errors.New("company logo too large")
	}
	return data, nil
}

func sanitizeCompanyLogo(data []byte) ([]byte, error) {
	if len(data) == 0 || len(data) > companyLogoMaxBytes {
		return nil, errors.New("invalid company logo size")
	}
	// Modern ICO containers often hold PNG images. Only extract a bounded
	// PNG frame, leaving bitmap and unsupported variants to the initials tile.
	if len(data) >= 6 && bytes.Equal(data[:4], []byte{0, 0, 1, 0}) {
		count := int(binary.LittleEndian.Uint16(data[4:6]))
		for i := 0; i < count && i < 32 && 6+16*(i+1) <= len(data); i++ {
			frame := data[6+16*i:]
			size, offset := uint64(binary.LittleEndian.Uint32(frame[8:12])), uint64(binary.LittleEndian.Uint32(frame[12:16]))
			if offset+size <= uint64(len(data)) && bytes.HasPrefix(data[offset:offset+size], []byte("\x89PNG\r\n\x1a\n")) {
				data = data[offset : offset+size]
				break
			}
		}
	}
	config, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width < 3 || config.Height < 3 ||
		config.Width > companyLogoMaxSide || config.Height > companyLogoMaxSide {
		return nil, errors.New("invalid company logo dimensions")
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("decode company logo: %w", err)
	}
	var clean bytes.Buffer
	if err := png.Encode(&clean, img); err != nil {
		return nil, fmt.Errorf("encode company logo: %w", err)
	}
	return clean.Bytes(), nil
}
