package employer

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/telemetry"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/text/unicode/norm"
)

func (h *Handler) handleListOrganizations(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	organizations, err := h.repo.ListOrganizations(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"organizations": organizations})
}

func (h *Handler) handleGetOrganization(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	organization, found, err := h.memberOrganization(r.Context(), p.ID, r.PathValue("orgId"))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "organization not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"organization": organization})
}

// memberOrganization is the organization as its member sees it, with that
// member's own membership (role) filled in — the shape GET and PATCH share.
func (h *Handler) memberOrganization(ctx context.Context, profileID, organizationID string) (Organization, bool, error) {
	organizations, err := h.repo.ListOrganizations(ctx, profileID)
	if err != nil {
		return Organization{}, false, err
	}
	for _, organization := range organizations {
		if organization.ID == organizationID {
			return organization, true, nil
		}
	}
	return Organization{}, false, nil
}

func (h *Handler) handleCreateOrganization(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		Name       string `json:"name"`
		Slug       string `json:"slug"`
		WebsiteURL string `json:"websiteUrl"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	body.Name = strings.TrimSpace(body.Name)
	explicitSlug := strings.TrimSpace(body.Slug) != ""
	if explicitSlug {
		body.Slug = organizationSlugRaw(body.Slug, false)
	} else {
		body.Slug = organizationSlug(body.Name)
	}
	body.WebsiteURL = strings.TrimSpace(body.WebsiteURL)
	if message := organizationNameProblem(body.Name); message != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", message)
		return
	}
	if body.WebsiteURL != "" && !validHTTPURL(body.WebsiteURL) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter the full website address, starting with https://.")
		return
	}
	if explicitSlug && (len(body.Slug) < 2 || len(body.Slug) > maxOrganizationSlug) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Use 2 to 80 letters, numbers or dashes for the company address.")
		return
	}
	if len(body.Slug) < 2 {
		// A name in a non-Latin script has no ASCII slug; the address still needs
		// one, and a shared "company" base would run out of numbered suffixes.
		body.Slug = slugWithSuffix("company", randomSlugSuffix())
	}
	limit := maxOrganizationsPerAccount
	if p.HasStaffEntitlements() || p.CanManageJobSources() {
		limit = 0
	}
	var organization Organization
	var err error
	for attempt := 1; attempt <= maxSlugAttempts; attempt++ {
		candidate := slugCandidate(body.Slug, attempt)
		if attempt > numberedSlugAttempts {
			// A popular name past its numbered suffixes takes a random one, so
			// creating the company can never run out of addresses.
			candidate = slugWithSuffix(body.Slug, randomSlugSuffix())
		}
		organization, err = h.repo.CreateOrganization(
			r.Context(), p.ID, body.Name, candidate, body.WebsiteURL, limit,
		)
		// Slugs are global, so two companies called "Acme" must not block each
		// other: a derived slug moves on to the next free suffix.
		if explicitSlug || !isSlugConflict(err) {
			break
		}
	}
	if errors.Is(err, ErrOrganizationLimit) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "One account can create up to 10 companies. Ask the LinearBits team if you need more.")
		return
	}
	if IsConflict(err) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "That company address is taken. Choose another.")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"organization": organization})
}

func (h *Handler) handleUpdateOrganization(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	var patch OrganizationPatch
	if !decodeJSON(w, r, &patch) {
		return
	}
	if patch.Name != nil {
		value := strings.TrimSpace(*patch.Name)
		if message := organizationNameProblem(value); message != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", message)
			return
		}
		patch.Name = &value
	}
	if patch.WebsiteURL != nil {
		value := strings.TrimSpace(*patch.WebsiteURL)
		if value != "" && !validHTTPURL(value) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter the full website address, starting with https://.")
			return
		}
		patch.WebsiteURL = &value
	}
	updated, err := h.repo.UpdateOrganization(r.Context(), r.PathValue("orgId"), p.ID, patch)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	// The update row has no membership; answer with what GET returns so the
	// client keeps the caller's role instead of reading an empty one.
	organization, found, err := h.memberOrganization(r.Context(), p.ID, updated.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		organization = updated
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"organization": organization})
}

func (h *Handler) handleCreateClaim(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	var body struct {
		Domain string `json:"domain"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	domain, ok := normalizeDomain(body.Domain)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter your company domain, like acme.com.")
		return
	}
	random := make([]byte, 24)
	if _, err := rand.Read(random); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "challenge generation failed")
		return
	}
	token := "linearbits-" + base64.RawURLEncoding.EncodeToString(random)
	hash := sha256.Sum256([]byte(token))
	expiresAt := h.now().UTC().Add(72 * time.Hour)
	claimID, err := h.repo.CreateClaim(r.Context(), r.PathValue("orgId"), p.ID, domain, hash[:], expiresAt)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"challenge": ClaimChallenge{
		ClaimID: claimID, Domain: domain, Record: "_linearbits-verification." + domain,
		Token: token, ExpiresAt: expiresAt, Status: "pending",
	}})
}

func (h *Handler) handleVerifyDomain(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	var body struct {
		Method string `json:"method"`
		Domain string `json:"domain"`
	}
	if !decodeOptionalJSON(w, r, &body) {
		return
	}
	if body.Method == "manual" {
		h.requestManualVerification(w, r, p, body.Domain)
		return
	}
	domain, err := h.repo.PendingClaimDomain(r.Context(), r.PathValue("orgId"))
	if errors.Is(err, ErrNotFound) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "No domain claim is waiting for a DNS check. Claim your domain to get a TXT record.")
		return
	}
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	records, err := h.lookupTXT(r.Context(), "_linearbits-verification."+domain)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "We couldn’t find the verification TXT record yet. DNS changes can take up to an hour; try again later.")
		return
	}
	for _, record := range records {
		hash := sha256.Sum256([]byte(strings.TrimSpace(record)))
		err = h.repo.VerifyClaim(r.Context(), r.PathValue("orgId"), p.ID, hash[:])
		if err == nil {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"verified": true, "status": "verified"})
			return
		}
		if !errors.Is(err, ErrNotFound) {
			writeRepositoryError(w, r, err)
			return
		}
	}
	httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "The TXT record we found doesn’t match. Copy the value again, or claim the domain again for a new one.")
}

func (h *Handler) handleManualVerification(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	var body struct {
		Domain string `json:"domain"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	h.requestManualVerification(w, r, p, body.Domain)
}

func (h *Handler) requestManualVerification(w http.ResponseWriter, r *http.Request, p *profile.Profile, rawDomain string) {
	domain, ok := normalizeDomain(rawDomain)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter your company domain, like acme.com.")
		return
	}
	if err := h.repo.RequestManualVerification(r.Context(), r.PathValue("orgId"), p.ID, domain); err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusAccepted, map[string]any{"status": "manual_pending"})
}

func (h *Handler) handleApproveManualVerification(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	if !p.CanManageJobSources() {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "platform admin required")
		return
	}
	if !requireUUID(w, r, r.PathValue("orgId"), "organization not found") {
		return
	}
	var body struct {
		Approved *bool `json:"approved"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	approved := true
	if body.Approved != nil {
		approved = *body.Approved
	}
	if err := h.repo.ApproveManualVerification(r.Context(), r.PathValue("orgId"), p.ID, approved); err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	status := "manual_verified"
	if !approved {
		status = "rejected"
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"status": status})
}

func (h *Handler) handleListMembers(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	members, err := h.repo.ListMembers(r.Context(), r.PathValue("orgId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	for i := range members {
		members[i] = sanitizeInvitedMembership(members[i])
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"members": members})
}

func (h *Handler) handleAddMember(w http.ResponseWriter, r *http.Request) {
	p, access, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	var body struct {
		ProfileID string `json:"profileId"`
		Email     string `json:"email"`
		Role      string `json:"role"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	body.ProfileID = strings.TrimSpace(body.ProfileID)
	body.Email = strings.ToLower(strings.TrimSpace(body.Email))
	body.Role = strings.TrimSpace(body.Role)
	if !validRoles[body.Role] || body.Role == RoleOwner ||
		body.ProfileID == "" && !validEmail(body.Email) ||
		body.ProfileID != "" && (!validUUID(body.ProfileID) || (body.Email != "" && !validEmail(body.Email))) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter a valid work email and choose a role.")
		return
	}
	if body.ProfileID != "" {
		body.Email = ""
	}
	if !canInviteByProfileID(body.ProfileID, access) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "Verify your company before inviting teammates by profile ID, or invite by work email.")
		return
	}
	member, err := h.repo.AddMember(r.Context(), r.PathValue("orgId"), p.ID, body.ProfileID, body.Email, body.Role)
	if IsConflict(err) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "This person is already on your hiring team.")
		return
	}
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	// The membership is saved either way; the email outcome rides along so the
	// team panel can say whether the invitation went out.
	emailStatus, err := h.emailInvitation(r.Context(), r.PathValue("orgId"), member.ID, p.ID, false)
	var limit *inviteEmailLimitError
	if err != nil && !errors.As(err, &limit) {
		telemetry.Failure(r.Context(), "employer.invitation_email", err,
			"organizationId", r.PathValue("orgId"), "membershipId", member.ID)
		emailStatus = InviteEmailFailed
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"member": sanitizeInvitedMembership(member), "emailStatus": emailStatus})
}

func (h *Handler) handleListInvitations(w http.ResponseWriter, r *http.Request) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return
	}
	invitations, err := h.repo.ListInvitations(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"invitations": invitations})
}

// handleAnswerInvitation accepts or declines one of the signed-in account's
// hiring-team invitations. Accepting returns the company, so Hiring Studio
// can open it.
func (h *Handler) handleAnswerInvitation(accept bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, ok := h.signedIn(w, r)
		if !ok {
			return
		}
		memberID := r.PathValue("memberId")
		if !validUUID(memberID) {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "invitation not found")
			return
		}
		member, err := h.repo.RespondToInvitation(r.Context(), p.ID, memberID, accept)
		switch {
		case errors.Is(err, ErrNotFound):
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "invitation not found")
			return
		case errors.Is(err, ErrConflict):
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "You are already on this hiring team.")
			return
		case err != nil:
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
			return
		}
		if !accept {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"member": sanitizeInvitedMembership(member)})
			return
		}
		organization, _, err := h.memberOrganization(r.Context(), p.ID, member.OrganizationID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"member": member, "organization": organization})
	}
}

func (h *Handler) handleUpdateMember(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	// As removing a member answers: a malformed id names no member.
	if !validUUID(r.PathValue("memberId")) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "member not found")
		return
	}
	var body struct {
		Role string `json:"role"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if !validRoles[body.Role] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid role")
		return
	}
	member, err := h.repo.UpdateMemberRole(r.Context(), r.PathValue("orgId"), r.PathValue("memberId"), p.ID, body.Role)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"member": sanitizeInvitedMembership(member)})
}

func (h *Handler) handleDeleteMember(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessAdmin, false)
	if !ok {
		return
	}
	if !validUUID(r.PathValue("memberId")) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "member not found")
		return
	}
	if err := h.repo.RemoveMember(r.Context(), r.PathValue("orgId"), r.PathValue("memberId"), p.ID); err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

var slugInvalid = regexp.MustCompile(`[^a-z0-9]+`)

func slugify(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	value = slugInvalid.ReplaceAllString(value, "-")
	return strings.Trim(value, "-")
}

const (
	maxOrganizationName = 160
	maxOrganizationSlug = 80
	// maxSlugAttempts bounds the suffix search for a derived organization slug:
	// -2 … -5 first, then random suffixes.
	maxSlugAttempts      = 12
	numberedSlugAttempts = 5
)

var latinFolds = strings.NewReplacer(
	"ß", "ss", "æ", "ae", "œ", "oe", "ø", "o", "ł", "l", "đ", "d", "ð", "d", "þ", "th", "ı", "i",
)

func organizationSlug(value string) string { return organizationSlugRaw(value, true) }

func organizationSlugRaw(value string, clamp bool) string {
	folded := latinFolds.Replace(strings.ToLower(strings.TrimSpace(value)))
	var b strings.Builder
	for _, r := range norm.NFD.String(folded) {
		if !unicode.Is(unicode.Mn, r) {
			b.WriteRune(r)
		}
	}
	slug := slugify(b.String())
	if clamp && len(slug) > maxOrganizationSlug {
		slug = strings.Trim(slug[:maxOrganizationSlug], "-")
	}
	return slug
}

// slugCandidate is the slug tried on the given attempt: the base first, then
// base-2, base-3… trimmed so the suffix still fits.
func slugCandidate(base string, attempt int) string {
	if attempt <= 1 {
		return base
	}
	return slugWithSuffix(base, strconv.Itoa(attempt))
}

// slugWithSuffix is base-suffix, with base trimmed so the result fits.
func slugWithSuffix(base, suffix string) string {
	suffix = "-" + suffix
	if len(base)+len(suffix) > maxOrganizationSlug {
		base = strings.Trim(base[:maxOrganizationSlug-len(suffix)], "-")
	}
	return base + suffix
}

// randomSlugSuffix is six random hex characters.
func randomSlugSuffix() string {
	random := make([]byte, 3)
	if _, err := rand.Read(random); err != nil {
		return strconv.FormatInt(time.Now().UnixNano()%0xffffff, 16)
	}
	return hex.EncodeToString(random)
}

func isSlugConflict(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505" &&
		strings.Contains(pgErr.ConstraintName, "slug")
}

// organizationNameProblem is why a company name cannot be saved, or "".
// Lengths count characters, so a name in any script gets the same room.
func organizationNameProblem(name string) string {
	switch length := utf8.RuneCountInString(name); {
	case length < 2:
		return "Enter a company name of at least 2 characters."
	case length > maxOrganizationName:
		return "Keep the company name under 160 characters."
	}
	return ""
}

var domainPattern = regexp.MustCompile(`^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$`)

func normalizeDomain(value string) (string, bool) {
	value = strings.ToLower(strings.TrimSpace(value))
	if strings.Contains(value, "://") {
		parsed, err := url.Parse(value)
		if err != nil {
			return "", false
		}
		value = parsed.Hostname()
	}
	value = strings.TrimSuffix(value, ".")
	// The company domain is acme.com, not its www host.
	value = strings.TrimPrefix(value, "www.")
	if len(value) > 253 || net.ParseIP(value) != nil || !domainPattern.MatchString(value) {
		return "", false
	}
	return value, true
}
