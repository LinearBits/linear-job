package privacy

import "github.com/LinearBits/linear-bits/shared/jobcontract"

// employerErasureRules covers the rest of the Jobs schema: the jobhub
// organiser, employer hiring teams, clipped jobs and operator attribution.
// Runs after seekerErasureRules.
var employerErasureRules = []jobcontract.ErasureRule{
	// Jobs data served by linear-job's jobhub module. Every statement is
	// Optional (see ErasureRule.Optional).
	{
		Table: "linear_job.jobtrace_applicant_profile", Column: "profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		SQL: `update linear_job.jobtrace_applicant_profile
   set full_name = '', email = '', phone = '', location = '', address = '',
       linkedin_url = '', github_url = '', portfolio_url = '',
       gender = '', veteran_status = '', disability_status = '',
       employment_status = '', start_mode = '', start_date = null, date_of_birth = null,
       address_line2 = '', city = '', region = '', postal_code = '', country = '',
       nationality = '', race_ethnicity = '', sexual_orientation = '', transgender = '',
       authorized_countries = '{}', security_clearance = '', drivers_license = null,
       current_salary = null, expected_bonus = null, wants_equity = null,
       gpa = null, gpa_scale = null,
       updated_at = now()
 where profile_id = $1`,
		Reason: "The applicant vault, carrying special-category data (gender, veteran " +
			"and disability status, race or ethnicity, sexual orientation, transgender " +
			"identity, nationality) and date of birth. Every identifying column is cleared in place.",
	},
	{Table: "linear_job.jobtrace_saved_searches", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_contacts", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_contact_touches", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_autopilot_runs", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_email_apply_operations", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_email_forward_outbox", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_extension_tokens", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_interview_events", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_bookmarks", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_mutes", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_application_events", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_offers", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_interview_prep_notes", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_company_watches", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_company_suggestions", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.interview_prep_plans", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.jobtrace_work_search_activities", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.notification_email_outbox", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.notification_preferences", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.employer_notifications", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	// Locks every organisation the person belongs to, in id order, with the
	// same row lock RemoveMember and UpdateMemberRole take (lockOrganizationTx).
	// It must be its own statement: under read committed the next statement
	// takes a fresh snapshot after the lock is granted, so two co-owners erased
	// at once cannot each count the other as the remaining owner.
	{
		Table: "linear_job.employer_memberships", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true,
		SQL: lockMemberOrganizationsSQL,
		Reason: "Changes nothing: serialises the owner-succession check below against concurrent erasures " +
			"and membership changes in the same organisations.",
	},
	// Before the person's memberships go, every organisation they alone own
	// passes to its longest-standing remaining active member (admins first),
	// with an audit record, so erasure cannot strand a staffed organisation
	// without an owner. An organisation with no other active member is left
	// ownerless, and its published postings are closed the way
	// TransitionPosting closes one, so nobody applies to a job nobody can read.
	{
		Table: "linear_job.employer_memberships", Column: "profile_id", Action: jobcontract.ErasureDelete, Optional: true,
		SQL: ownerSuccessionThenDeleteMembershipsSQL,
	},
	{Table: "linear_job.employer_company_claims", Column: "claimant_profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	{Table: "linear_job.employer_applicant_assignments", Column: "assignee_profile_id", Action: jobcontract.ErasureDelete, Optional: true},
	// Jobs clipped through the extension (migration 417). Deleted, never
	// scrubbed: a null owner is the public catalog, so unlinking would publish
	// the person's private clips. Runs after every rule above that deletes this
	// person's own rows pointing at a job, so the FK SET NULL / CASCADE actions
	// on those tables have nothing left to touch. No reference to jobtrace_jobs
	// restricts a delete. The ones that reach other people are the dedupe
	// links: canonical_job_id is ON DELETE SET NULL and search reads only
	// is_canonical rows, so a public posting parented by a private clip would
	// drop out of every search, and the clip's jobtrace_job_sources sightings
	// would cascade away. Before the delete, the same statement repairs each
	// such cluster the way migration 418 does: one public child wins (active and
	// visible, then source priority, then last seen), the rest of the cluster is
	// re-parented beneath it, and the clip's sightings move to it. A clip with
	// no public child leaves its other children (other members' own clips,
	// private to them) canonical on their own.
	{
		Table: "linear_job.jobtrace_jobs", Column: "owner_profile_id", Action: jobcontract.ErasureDelete, Optional: true,
		SQL: `with owned as (
  select id from linear_job.jobtrace_jobs where owner_profile_id = $1
), winners as (
  select distinct on (c.canonical_job_id) c.canonical_job_id as parent_id, c.id as winner_id
  from linear_job.jobtrace_jobs c
  where c.canonical_job_id in (select id from owned)
    and c.owner_profile_id is null
  order by c.canonical_job_id,
           (c.status = 'active' and not c.hidden) desc,
           c.source_priority desc,
           c.last_seen_at desc,
           c.id
), reparented as (
  update linear_job.jobtrace_jobs j
     set is_canonical = (j.id = w.winner_id),
         canonical_job_id = case when j.id = w.winner_id then null else w.winner_id end
    from winners w
   where j.canonical_job_id = w.parent_id
     and j.owner_profile_id is distinct from $1
  returning j.id
), orphaned as (
  update linear_job.jobtrace_jobs j
     set canonical_job_id = null, is_canonical = true
   where j.canonical_job_id in (select id from owned)
     and j.canonical_job_id not in (select parent_id from winners)
     and j.owner_profile_id is distinct from $1
  returning j.id
), moved_sources as (
  insert into linear_job.jobtrace_job_sources
    (canonical_job_id, source_job_id, source, company_name, external_id, apply_url, first_seen_at, last_seen_at)
  select w.winner_id, s.source_job_id, s.source, s.company_name, s.external_id, s.apply_url,
         s.first_seen_at, s.last_seen_at
  from linear_job.jobtrace_job_sources s
  join winners w on w.parent_id = s.canonical_job_id
  where s.source_job_id not in (select id from owned)
  on conflict (canonical_job_id, source_job_id) do update
    set last_seen_at = greatest(linear_job.jobtrace_job_sources.last_seen_at, excluded.last_seen_at)
  returning id
)
delete from linear_job.jobtrace_jobs where owner_profile_id = $1`,
	},
	{Table: "linear_job.employer_applicant_events", Column: "actor_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "Employer's applicant-pipeline history; only the actor byline is dropped."},
	{Table: "linear_job.employer_audit_records", Column: "actor_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "Employer audit trail; only the actor byline is dropped."},
	{Table: "linear_job.employer_company_claims", Column: "reviewed_by_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "Operator attribution on an employer's claim."},
	{Table: "linear_job.employer_job_posting_versions", Column: "changed_by_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "The posting belongs to the employer; only the editor byline is dropped."},
	{Table: "linear_job.employer_memberships", Column: "invited_by_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "Somebody else's membership; only the inviter byline is dropped."},
	{Table: "linear_job.employer_erp_links", Column: "linked_by_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "The employer's link to its ERP workspace stays; only who linked it is dropped."},
	{Table: "linear_job.employer_messages", Column: "sender_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "The recipient's copy of a message stays readable; only the sender link is dropped."},
	{Table: "linear_job.jobtrace_email_apply_resolution_audit", Column: "actor_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "Audit trail; only the actor byline is dropped."},
	{
		Table: "linear_job.jobtrace_email_apply_resolution_audit", Column: "profile_id",
		Action: jobcontract.ErasureScrub, Optional: true,
		SQL: `update linear_job.jobtrace_email_apply_resolution_audit
   set note = ''
 where profile_id = $1 and note <> ''`,
		Reason: "Append-only record of a decision that restored a purchased credit, so " +
			"it is retained with the rest of the credit ledger. profile_id is not " +
			"null and cannot be unlinked without breaking the append-only " +
			"guarantee; it carries no direct identifier once the profiles row is " +
			"anonymised. note is operator free text that can name the person, and " +
			"is cleared. This column has no foreign key, so no schema sweep finds it.",
	},

	// ON DELETE RESTRICT: the schema refuses to orphan these, because they are an
	// employer organisation's records rather than the individual's. The
	// individual's own copy of this data (applications, résumé, applicant
	// profile) is deleted above, and what they sent an employer is scrubbed.
	{Table: "linear_job.employer_organizations", Column: "created_by_profile_id", Action: jobcontract.ErasureRetain, Optional: true,
		Reason: "The company itself. Deleting it would remove an organisation because one of its staff left."},
	{Table: "linear_job.employer_job_postings", Column: "created_by_profile_id", Action: jobcontract.ErasureRetain, Optional: true,
		Reason: "The employer's live job posting, and the candidates who applied to it depend on it existing."},
	{Table: "linear_job.employer_interviews", Column: "created_by_profile_id", Action: jobcontract.ErasureRetain, Optional: true,
		Reason: "The employer's scheduled interview with a candidate who is a different person."},
	{Table: "linear_job.employer_applicant_notes", Column: "author_profile_id", Action: jobcontract.ErasureRetain, Optional: true,
		Reason: "The employer's hiring record about a candidate. It is the candidate's personal data, not the author's, and the candidate has their own erasure route."},
	{Table: "linear_job.employer_applicant_assignments", Column: "assigned_by_profile_id", Action: jobcontract.ErasureRetain, Optional: true,
		Reason: "Who routed a candidate to a reviewer; the assignment belongs to the employer's pipeline."},
	{
		Table: "linear_job.employer_application_submissions", Column: "candidate_profile_id", Action: jobcontract.ErasureScrub, Optional: true,
		SQL: scrubApplicationSubmissionsSQL,
		Reason: "The employer's record that an application was received, which they need to defend a hiring " +
			"decision and count in their pipeline, so the row, its stage and dates stay. Everything the " +
			"candidate submitted (the stored CV file, the résumé and contact snapshots, answers, cover " +
			"letter, and the contact address on its message threads) is cleared in place, and the links to " +
			"their résumé and private application are dropped. " +
			"candidate_profile_id stays because the foreign key restricts deletion and the profile is anonymised.",
	},
	{Table: "linear_job.jobtrace_ingest_settings", Column: "updated_by", Action: jobcontract.ErasureScrub, Optional: true,
		Reason: "Operator attribution on the platform-wide Jobs ingest policy."},
}

// scrubApplicationSubmissionsSQL clears every field a candidate submitted to an
// employer, keeping the row for the employer's pipeline counts and stage
// history. A null resume_file makes the employer's CV download answer 404. The
// thread's candidate_email is the contact address copied from the submission;
// it is cleared too, so an employer reply cannot still mail the erased person.
// What the candidate wrote also sits in other people's rows: their messages on
// the thread, the members' "<name> applied" and "candidate reply" notices, and
// those notices' emails. The text is replaced (a message body cannot be empty)
// and undelivered emails are suppressed so they are never sent.
const scrubApplicationSubmissionsSQL = `with subs as (
  select id from linear_job.employer_application_submissions where candidate_profile_id = $1
), threads as (
  update linear_job.employer_message_threads t
     set candidate_email = ''
   where t.submission_id in (select id from subs) and t.candidate_email <> ''
  returning t.id
), candidate_messages as (
  update linear_job.employer_messages m
     set body = '` + erasedCandidateText + `'
    from linear_job.employer_message_threads t
   where t.id = m.thread_id and t.submission_id in (select id from subs)
     and m.direction = 'candidate' and m.body <> '` + erasedCandidateText + `'
  returning m.id
), notices as (
  update linear_job.employer_notifications n
     set body = ''
   where n.submission_id in (select id from subs)
     and n.kind in ('new_application', 'candidate_reply') and n.body <> ''
  returning n.id
), notice_emails as (
  update linear_job.notification_email_outbox o
     set body_text = '` + erasedCandidateText + `',
         suppressed_at = case when o.delivered_at is null and o.dead_lettered_at is null
                              then coalesce(o.suppressed_at, now()) else o.suppressed_at end,
         updated_at = now()
   where o.organization_id is not null
     and (o.dedupe_key like any (
            select 'application-event:' || e.id || ':employer:%'
              from linear_job.employer_applicant_events e
             where e.submission_id in (select id from subs))
       or o.dedupe_key like any (
            select 'candidate-message:' || m.id || ':employer:%'
              from linear_job.employer_messages m
              join linear_job.employer_message_threads t on t.id = m.thread_id
             where t.submission_id in (select id from subs) and m.direction = 'candidate'))
  returning o.id
)
update linear_job.employer_application_submissions
   set resume_file = null, resume_filename = '', resume_content_type = '', resume_title = '',
       resume_snapshot = '{}'::jsonb, contact_snapshot = '{}'::jsonb, answers_snapshot = '{}'::jsonb,
       cover_letter = '', idempotency_key = '',
       resume_id = null, resume_variant_id = null, private_application_id = null,
       updated_at = now()
 where candidate_profile_id = $1`

// erasedCandidateText stands in for text an erased candidate wrote. It is
// spliced into SQL literals, so it must never contain a straight quote.
const erasedCandidateText = "[Removed at the candidate’s request]"

const lockMemberOrganizationsSQL = `select o.id
  from linear_job.employer_organizations o
 where o.id in (select m.organization_id from linear_job.employer_memberships m where m.profile_id = $1)
 order by o.id
   for update of o`

// ownerSuccessionThenDeleteMembershipsSQL runs after lockMemberOrganizationsSQL.
// Closing a posting mirrors employer.TransitionPosting's "close" and its
// projectPostingTx(active=false) catalog update; keep the two in step. The
// posting version is bumped so a stale editor's save is refused, but no
// version snapshot is written: that snapshot is the Go Posting JSON.
const ownerSuccessionThenDeleteMembershipsSQL = `with sole as (
  select m.organization_id
  from linear_job.employer_memberships m
  where m.profile_id = $1 and m.role = 'owner' and m.status = 'active'
    and not exists (
      select 1 from linear_job.employer_memberships o
      where o.organization_id = m.organization_id and o.role = 'owner' and o.status = 'active'
        and o.profile_id is distinct from $1)
), heirs as (
  select distinct on (h.organization_id) h.organization_id, h.id
  from linear_job.employer_memberships h
  join sole s on s.organization_id = h.organization_id
  where h.status = 'active' and h.profile_id is not null and h.profile_id <> $1
  order by h.organization_id, (h.role = 'admin') desc,
           coalesce(h.joined_at, h.invited_at) asc, h.id
), promoted as (
  update linear_job.employer_memberships m
     set role = 'owner', updated_at = now()
    from heirs h
   where m.id = h.id
  returning m.organization_id, m.id
), audited as (
  insert into linear_job.employer_audit_records
    (organization_id, actor_profile_id, action, target_type, target_id, metadata)
  select organization_id, null, 'membership.owner_succession', 'membership', id::text,
         '{"reason":"previous_owner_erased"}'::jsonb
  from promoted
  returning id
), abandoned as (
  select s.organization_id from sole s
  where not exists (select 1 from heirs h where h.organization_id = s.organization_id)
), closed as (
  update linear_job.employer_job_postings p
     set status = 'closed', closed_at = now(), version = p.version + 1, updated_at = now()
    from abandoned a
   where p.organization_id = a.organization_id and p.status = 'published'
  returning p.id, p.organization_id, p.catalog_job_id
), unlisted as (
  update linear_job.jobtrace_jobs j
     set status = 'gone', hidden = true, disappeared_at = coalesce(j.disappeared_at, now()),
         last_changed_at = now()
    from closed c
    join linear_job.employer_organizations org on org.id = c.organization_id
   where j.id = c.catalog_job_id and j.company_id = org.catalog_company_id
  returning j.id
), closed_audited as (
  insert into linear_job.employer_audit_records
    (organization_id, actor_profile_id, action, target_type, target_id, metadata)
  select organization_id, null, 'posting.close', 'posting', id::text,
         '{"reason":"last_member_erased"}'::jsonb
  from closed
  returning id
)
delete from linear_job.employer_memberships where profile_id = $1`
