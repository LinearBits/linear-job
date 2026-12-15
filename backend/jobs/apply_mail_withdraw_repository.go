package jobs

import (
	"context"
	"encoding/json"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// withdrawalContact is one address on record for an application's employer,
// with the thread it came from ("" for a saved contact).
type withdrawalContact struct {
	ThreadID string
	Address  string
	ReplyTo  json.RawMessage
}

// WithdrawalContacts lists the addresses on record for an application's
// employer, best first: authenticated senders on its mail threads (with the
// Reply-To they asked for), then the addresses the candidate wrote to there,
// then its saved contacts; newest first in each. Mail the receiving server
// did not authenticate is left out, Reply-To included: anyone can send it, so
// a withdrawal would go wherever its sender pointed.
func (r *Repository) WithdrawalContacts(ctx context.Context, profileID, applicationID string) ([]withdrawalContact, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select x.thread_id, x.address, x.reply_to from (
  select m.thread_id::text as thread_id, m.from_address as address,
         coalesce(m.raw_payload->'reply_to', 'null'::jsonb) as reply_to,
         0 as rank, m.received_at as at, m.id
    from linear_job.jobtrace_email_messages m
    join linear_job.jobtrace_email_threads t on t.id = m.thread_id and t.profile_id = m.profile_id and t.deleted_at is null
   where m.profile_id = $1 and t.application_id = $2 and m.direction = 'inbound' and m.sender_verified
  union all
  select m.thread_id::text, unnest(m.to_addresses), 'null'::jsonb, 1, m.received_at, m.id
    from linear_job.jobtrace_email_messages m
    join linear_job.jobtrace_email_threads t on t.id = m.thread_id and t.profile_id = m.profile_id and t.deleted_at is null
   where m.profile_id = $1 and t.application_id = $2 and m.direction = 'outbound' and not `+forwardedCopy("m")+`
  union all
  select '', c.email, 'null'::jsonb, 2, c.updated_at, 0
    from linear_job.jobtrace_application_contacts ac
    join linear_job.jobtrace_contacts c on c.id = ac.contact_id and c.profile_id = $1
   where ac.application_id = $2 and c.email <> ''
) x
order by x.rank, x.at desc, x.id desc
limit 25`, pid, aid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []withdrawalContact
	for rows.Next() {
		var c withdrawalContact
		if err := rows.Scan(&c.ThreadID, &c.Address, &c.ReplyTo); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
