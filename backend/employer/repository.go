package employer

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var (
	ErrNotFound            = errors.New("not found")
	ErrConflict            = errors.New("conflict")
	ErrInsufficientRole    = errors.New("insufficient organization role")
	ErrLastOwner           = errors.New("organization must retain an owner")
	ErrInvalidResume       = errors.New("owned resume attachment required")
	ErrInvalidInterview    = errors.New("invalid interview")
	ErrIdempotencyConflict = errors.New("idempotency key already used")
	ErrUnverified          = errors.New("verified organization required")
	ErrInvalidTransition   = errors.New("invalid lifecycle transition")
	ErrInvalidPosting      = errors.New("posting is incomplete")
	ErrInvalidAnswers      = errors.New("screening answers are invalid")
	// ErrCandidateEmailRequired: the applicant has no contact email on file.
	ErrCandidateEmailRequired = errors.New("add an email to your profile before applying")
	ErrInvalidMessage         = errors.New("invalid message")
	ErrJobNotAccepting        = errors.New("job is not accepting applications")
	ErrStalePosting           = errors.New("job changed; reload and retry")
	// ErrInvalidAssignee: the chosen owner is not an active member of the team.
	ErrInvalidAssignee = errors.New("choose an owner from your hiring team")
	// ErrAlreadyVerified: claiming the domain the company is already verified for
	// would only take its live roles down until it is verified again.
	ErrAlreadyVerified = errors.New("your company is already verified for this domain")
	// ErrNotTechRole rejects publishing a title the role classifier does not
	// read as a technology role while the IT-only focus is on.
	ErrNotTechRole = errors.New("LinearBits Jobs lists technology roles only: the title must name a software, " +
		"web, mobile, data, AI/ML, DevOps/cloud, security, QA, IT, architecture or engineering-leadership role")
)

type ResumeSource interface {
	ResumeFileForOwner(context.Context, string, string) (string, string, []byte, bool, error)
}

type Repository struct {
	resumeSource               ResumeSource
	profileLookup              jobcontract.ProfileLookup
	db                         *database.DB
	files                      jobcontract.FileStore
	notificationEmailAvailable bool
	renderResume               ResumeRenderer
}

func NewRepository(db *database.DB) *Repository { return &Repository{db: db} }

func (r *Repository) SetResumeSource(source ResumeSource) { r.resumeSource = source }

// SetFileStore wires shared object storage for submitted résumé PDF/DOCX copies.
func (r *Repository) SetFileStore(store jobcontract.FileStore) {
	if r != nil {
		r.files = store
	}
}

func (r *Repository) SetProfileLookup(lookup jobcontract.ProfileLookup) {
	if r != nil {
		r.profileLookup = lookup
	}
}

func (r *Repository) SetNotificationEmailAvailable(available bool) {
	if r != nil {
		r.notificationEmailAvailable = available
	}
}

// SetResumeRenderer wires the PDF renderer a first-party application uses to
// send the résumé (or tailored variant) the candidate picked. Nil keeps the
// original upload as the attachment.
func (r *Repository) SetResumeRenderer(render ResumeRenderer) {
	if r != nil {
		r.renderResume = render
	}
}

func IsConflict(err error) bool {
	if errors.Is(err, ErrConflict) || errors.Is(err, ErrIdempotencyConflict) {
		return true
	}
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func isVerifiedStatus(status string) bool {
	return status == "verified" || status == "manual_verified"
}

func (r *Repository) ListOrganizations(ctx context.Context, profileID string) ([]Organization, error) {
	if r == nil || r.db == nil {
		return nil, errors.New("database unavailable")
	}
	rows, err := r.db.Pool().Query(ctx, `
		select
		  o.id::text, coalesce(o.catalog_company_id::text, ''), o.name, o.slug,
		  o.website_url, o.claimed_domain, o.verification_status,
		  o.verification_method, o.created_by_profile_id::text, o.created_at, o.updated_at,
		  m.id::text, coalesce(m.profile_id::text, ''), coalesce(m.invite_email, ''),
		  m.role, m.status, m.invited_at, m.joined_at, m.updated_at
		from jobs.employer_memberships m
		join jobs.employer_organizations o on o.id=m.organization_id
		where m.profile_id=$1::uuid and m.status='active'
		order by o.name, o.created_at`, profileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Organization, 0)
	for rows.Next() {
		var o Organization
		var joined *time.Time
		if err := rows.Scan(
			&o.ID, &o.CatalogCompanyID, &o.Name, &o.Slug,
			&o.WebsiteURL, &o.ClaimedDomain, &o.VerificationStatus,
			&o.VerificationMethod, &o.CreatedByProfileID, &o.CreatedAt, &o.UpdatedAt,
			&o.Membership.ID, &o.Membership.ProfileID, &o.Membership.InviteEmail,
			&o.Membership.Role, &o.Membership.Status,
			&o.Membership.InvitedAt, &joined, &o.Membership.UpdatedAt,
		); err != nil {
			return nil, err
		}
		o.Verified = isVerifiedStatus(o.VerificationStatus)
		o.Membership.OrganizationID = o.ID
		o.Membership.JoinedAt = joined
		out = append(out, o)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(out) > 0 && r.profileLookup != nil {
		p, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
		if err != nil {
			return nil, err
		}
		if p != nil {
			for i := range out {
				out[i].Membership.DisplayName = p.DisplayName
			}
		}
	}
	return out, nil
}

func (r *Repository) GetAccess(ctx context.Context, organizationID, profileID string) (Access, error) {
	var a Access
	err := r.db.Pool().QueryRow(ctx, `
		select o.id::text, m.profile_id::text, m.role, o.verification_status
		from jobs.employer_memberships m
		join jobs.employer_organizations o on o.id=m.organization_id
		where m.organization_id=$1::uuid and m.profile_id=$2::uuid and m.status='active'`,
		organizationID, profileID,
	).Scan(&a.OrganizationID, &a.ProfileID, &a.Role, &a.VerificationStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return Access{}, ErrNotFound
	}
	return a, err
}

func (r *Repository) PendingClaimDomain(ctx context.Context, organizationID string) (string, error) {
	var domain string
	err := r.db.Pool().QueryRow(ctx, `
		select domain from jobs.employer_company_claims
		where organization_id=$1::uuid and status='pending' and expires_at > now()
		order by created_at desc limit 1`, organizationID).Scan(&domain)
	return domain, wrapNotFound(err)
}

// CreateOrganization makes profileID the owner of a new company. limit caps
// the companies one account may create (0: no cap).
func (r *Repository) CreateOrganization(ctx context.Context, profileID, name, slug, websiteURL string, limit int) (Organization, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Organization{}, err
	}
	defer database.RollbackTx(ctx, tx)
	if limit > 0 {
		count, err := countCreatedOrganizationsTx(ctx, tx, profileID)
		if err != nil {
			return Organization{}, err
		}
		if count >= limit {
			return Organization{}, ErrOrganizationLimit
		}
	}

	var o Organization
	err = tx.QueryRow(ctx, `
		insert into jobs.employer_organizations(
		  name, slug, website_url, created_by_profile_id
		) values ($1, $2, $3, $4::uuid)
		returning id::text, name, slug, website_url, claimed_domain,
		  verification_status, verification_method, created_by_profile_id::text,
		  created_at, updated_at`,
		name, slug, websiteURL, profileID,
	).Scan(
		&o.ID, &o.Name, &o.Slug, &o.WebsiteURL, &o.ClaimedDomain,
		&o.VerificationStatus, &o.VerificationMethod, &o.CreatedByProfileID,
		&o.CreatedAt, &o.UpdatedAt,
	)
	if err != nil {
		return Organization{}, err
	}
	o.Verified = false
	o.Membership.OrganizationID = o.ID
	o.Membership.ProfileID = profileID
	o.Membership.Role = RoleOwner
	o.Membership.Status = "active"
	err = tx.QueryRow(ctx, `
		insert into jobs.employer_memberships(
		  organization_id, profile_id, role, status, invited_by_profile_id, joined_at
		) values ($1::uuid, $2::uuid, 'owner', 'active', $2::uuid, now())
		returning id::text, invited_at, joined_at, updated_at`,
		o.ID, profileID,
	).Scan(&o.Membership.ID, &o.Membership.InvitedAt, &o.Membership.JoinedAt, &o.Membership.UpdatedAt)
	if err != nil {
		return Organization{}, err
	}
	if err := auditTx(ctx, tx, o.ID, profileID, "organization.created", "organization", o.ID, `{}`); err != nil {
		return Organization{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Organization{}, err
	}
	return o, nil
}

func (r *Repository) UpdateOrganization(ctx context.Context, organizationID, actorID string, patch OrganizationPatch) (Organization, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Organization{}, err
	}
	defer database.RollbackTx(ctx, tx)
	var o Organization
	err = tx.QueryRow(ctx, `
		update jobs.employer_organizations
		set name=coalesce($2, name), website_url=coalesce($3, website_url), updated_at=now()
		where id=$1::uuid
		returning id::text, coalesce(catalog_company_id::text, ''), name, slug,
		  website_url, claimed_domain, verification_status, verification_method,
		  created_by_profile_id::text, created_at, updated_at`,
		organizationID, patch.Name, patch.WebsiteURL,
	).Scan(
		&o.ID, &o.CatalogCompanyID, &o.Name, &o.Slug, &o.WebsiteURL,
		&o.ClaimedDomain, &o.VerificationStatus, &o.VerificationMethod,
		&o.CreatedByProfileID, &o.CreatedAt, &o.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return Organization{}, ErrNotFound
	}
	if err != nil {
		return Organization{}, err
	}
	o.Verified = isVerifiedStatus(o.VerificationStatus)
	if o.CatalogCompanyID != "" {
		if _, err := tx.Exec(ctx, `
			update jobs.jobtrace_companies
			set name=$2
			where id=$1::uuid`,
			o.CatalogCompanyID, o.Name,
		); err != nil {
			return Organization{}, err
		}
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "organization.updated", "organization", organizationID, `{}`); err != nil {
		return Organization{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Organization{}, err
	}
	return o, nil
}

func (r *Repository) CreateClaim(ctx context.Context, organizationID, profileID, domain string, tokenHash []byte, expiresAt time.Time) (string, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return "", err
	}
	defer database.RollbackTx(ctx, tx)
	if _, err := tx.Exec(ctx, `
		update jobs.employer_company_claims
		set status='expired', updated_at=now()
		where organization_id=$1::uuid and status in ('pending', 'manual_pending')`,
		organizationID); err != nil {
		return "", err
	}
	postings, err := lockPublishedPostingsTx(ctx, tx, organizationID)
	if err != nil {
		return "", err
	}
	if err := refuseVerifiedDomainTx(ctx, tx, organizationID, domain); err != nil {
		return "", err
	}
	var claimID string
	err = tx.QueryRow(ctx, `
		insert into jobs.employer_company_claims(
		  organization_id, claimant_profile_id, domain, verification_token_hash, status, expires_at
		) values ($1::uuid, $2::uuid, $3, $4, 'pending', $5)
		returning id::text`,
		organizationID, profileID, domain, tokenHash, expiresAt,
	).Scan(&claimID)
	if err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `
		update jobs.employer_organizations
		set claimed_domain=$2, verification_status='pending',
		    verification_method='dns', updated_at=now()
		where id=$1::uuid`, organizationID, domain); err != nil {
		return "", err
	}
	if err := projectPublishedPostingsTx(ctx, tx, postings, false); err != nil {
		return "", err
	}
	if err := hidePostingsPublishedSinceTx(ctx, tx, organizationID, postings); err != nil {
		return "", err
	}
	if err := auditTx(ctx, tx, organizationID, profileID, "company_claim.created", "claim", claimID, `{}`); err != nil {
		return "", err
	}
	return claimID, tx.Commit(ctx)
}

// refuseVerifiedDomainTx stops a new claim for the domain the company is
// already verified for: re-claiming it would un-verify the company and take its
// live roles off the board until the claim is verified again. A different
// domain is a deliberate move and goes ahead.
//
// Lock order: every claim path (CreateClaim, RequestManualVerification,
// VerifyClaim, ApproveManualVerification) takes the org's claim rows, then its
// published postings, then the organization row, the same order posting
// transitions use (posting, then organization). Callers run this only after
// lockPublishedPostingsTx so the organization row is never locked earlier.
func refuseVerifiedDomainTx(ctx context.Context, tx pgx.Tx, organizationID, domain string) error {
	var status, claimed string
	err := tx.QueryRow(ctx, `
		select verification_status, claimed_domain
		from jobs.employer_organizations
		where id=$1::uuid
		for update`, organizationID).Scan(&status, &claimed)
	if err != nil {
		return wrapNotFound(err)
	}
	claimed = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(claimed)), "www.")
	if isVerifiedStatus(status) && claimed == strings.TrimPrefix(domain, "www.") {
		return ErrAlreadyVerified
	}
	return nil
}

func (r *Repository) VerifyClaim(ctx context.Context, organizationID, profileID string, tokenHash []byte) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	var claimID string
	err = tx.QueryRow(ctx, `
		update jobs.employer_company_claims
		set status='verified', verified_at=now(), updated_at=now()
		where organization_id=$1::uuid and status='pending'
		  and expires_at > now() and verification_token_hash=$2
		returning id::text`, organizationID, tokenHash).Scan(&claimID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	postings, err := lockPublishedPostingsTx(ctx, tx, organizationID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update jobs.employer_organizations
		set verification_status='verified', verification_method='dns', updated_at=now()
		where id=$1::uuid`, organizationID); err != nil {
		return err
	}
	if err := projectPublishedPostingsTx(ctx, tx, postings, true); err != nil {
		return err
	}
	if err := auditTx(ctx, tx, organizationID, profileID, "company_claim.verified", "claim", claimID, `{}`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r *Repository) RequestManualVerification(ctx context.Context, organizationID, profileID, domain string) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	if _, err := tx.Exec(ctx, `
		update jobs.employer_company_claims
		set status='expired', updated_at=now()
		where organization_id=$1::uuid and status in ('pending', 'manual_pending')`,
		organizationID); err != nil {
		return err
	}
	postings, err := lockPublishedPostingsTx(ctx, tx, organizationID)
	if err != nil {
		return err
	}
	if err := refuseVerifiedDomainTx(ctx, tx, organizationID, domain); err != nil {
		return err
	}
	var claimID string
	err = tx.QueryRow(ctx, `
		insert into jobs.employer_company_claims(
		  organization_id, claimant_profile_id, domain, status
		) values ($1::uuid, $2::uuid, $3, 'manual_pending')
		returning id::text`, organizationID, profileID, domain).Scan(&claimID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update jobs.employer_organizations
		set claimed_domain=$2, verification_status='manual_pending',
		    verification_method='manual', updated_at=now()
		where id=$1::uuid`, organizationID, domain); err != nil {
		return err
	}
	if err := projectPublishedPostingsTx(ctx, tx, postings, false); err != nil {
		return err
	}
	if err := hidePostingsPublishedSinceTx(ctx, tx, organizationID, postings); err != nil {
		return err
	}
	if err := auditTx(ctx, tx, organizationID, profileID, "company_claim.manual_requested", "claim", claimID, `{}`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r *Repository) ApproveManualVerification(ctx context.Context, organizationID, reviewerID string, approved bool) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	claimStatus, orgStatus, action := "manual_verified", "manual_verified", "company_claim.manual_approved"
	if !approved {
		claimStatus, orgStatus, action = "rejected", "rejected", "company_claim.manual_rejected"
	}
	var claimID string
	err = tx.QueryRow(ctx, `
		update jobs.employer_company_claims
		set status=$2, reviewed_by_profile_id=$3::uuid,
		    verified_at=case when $2='manual_verified' then now() else null end,
		    updated_at=now()
		where id=(
		  select id from jobs.employer_company_claims
		  where organization_id=$1::uuid and status='manual_pending'
		  order by created_at desc limit 1
		)
		returning id::text`, organizationID, claimStatus, reviewerID).Scan(&claimID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	postings, err := lockPublishedPostingsTx(ctx, tx, organizationID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update jobs.employer_organizations
		set verification_status=$2, verification_method='manual', updated_at=now()
		where id=$1::uuid`, organizationID, orgStatus); err != nil {
		return err
	}
	if err := projectPublishedPostingsTx(ctx, tx, postings, approved); err != nil {
		return err
	}
	if !approved {
		if err := hidePostingsPublishedSinceTx(ctx, tx, organizationID, postings); err != nil {
			return err
		}
	}
	if err := auditTx(ctx, tx, organizationID, reviewerID, action, "claim", claimID, `{}`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
