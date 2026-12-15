-- name: SetJobMuteReasonCode :execrows
-- The structured dismiss reason of a job mute (board_dismiss_reasons.go).
update linear_job.jobtrace_mutes
set reason_code = sqlc.arg(reason_code)::text
where id = sqlc.arg(id)::uuid and profile_id = sqlc.arg(profile_id)::uuid and kind = 'job';
