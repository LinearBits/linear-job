package ingest

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// loadContentBackfillRows reads a keyset page after `after`: with linkOut,
// rows of a link-out source not yet cut to an excerpt; otherwise other rows
// whose sponsorship details are restricted and whose requirements are unset.
func loadContentBackfillRows(ctx context.Context, db *database.DB, linkOut bool, providers []string, after pgtype.UUID, limit int) ([]contentRow, error) {
	rows, err := db.Pool().Query(ctx, `
select j.id, j.title, j.description, j.work_restrictions
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where ($2::uuid is null or j.id > $2::uuid)
  and case when $1::bool
    then c.ats_provider = any($3::text[]) and (not j.link_out or char_length(j.description) > 501)
    else not j.link_out and cardinality(j.work_restrictions) = 0 and j.sponsorship_details = any($4::text[])
  end
order by j.id
limit $5`, linkOut, after, providers, restrictedDetails, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []contentRow
	for rows.Next() {
		var row contentRow
		if err := rows.Scan(&row.id, &row.title, &row.description, &row.restrictions); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// saveContentBackfill writes requirement codes (comma-joined) and, for
// link-out rows, the excerpt, the marker and the apply URL to link out to.
func saveContentBackfill(ctx context.Context, db *database.DB, linkOut bool, ids []pgtype.UUID, descriptions, codes []string) error {
	_, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_jobs j
set work_restrictions = case when v.codes = '' then '{}'::text[] else string_to_array(v.codes, ',') end,
    description = case when $1::bool then v.description else j.description end,
    link_out = j.link_out or $1::bool,
    link_out_url = case when $1::bool and j.link_out_url = '' then left(j.apply_url, 2048) else j.link_out_url end
from (
  select unnest($2::uuid[]) as id, unnest($3::text[]) as description, unnest($4::text[]) as codes
) v
where j.id = v.id`, linkOut, ids, descriptions, codes)
	return err
}
