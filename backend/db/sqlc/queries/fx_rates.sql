-- name: ListFxRates :many
select currency, usd_per_unit::text as usd_per_unit, source, updated_at
from linear_job.fx_rates
order by currency;

-- name: UpsertFxRate :exec
insert into linear_job.fx_rates (currency, usd_per_unit, source, updated_at)
values (sqlc.arg(currency)::text, sqlc.arg(usd_per_unit)::text::numeric, sqlc.arg(source)::text, now())
on conflict (currency) do update
  set usd_per_unit = excluded.usd_per_unit,
      source = excluded.source,
      updated_at = now();
