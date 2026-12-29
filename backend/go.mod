module github.com/LinearBits/linear-job

go 1.26.11

require (
	github.com/LinearBits/linear-bits/shared v0.0.0
	github.com/google/uuid v1.6.0
	github.com/jackc/pgx/v5 v5.13.0
	golang.org/x/text v0.42.0
)

require (
	github.com/jackc/pgpassfile v1.0.0 // indirect
	github.com/jackc/pgservicefile v0.0.0-20240606120523-5a60cdf6a761 // indirect
	github.com/jackc/puddle/v2 v2.2.3 // indirect
	github.com/sergi/go-diff v1.4.5 // indirect
	golang.org/x/sync v0.23.0 // indirect
	golang.org/x/time v0.16.0 // indirect
)

// Local-only shared module resolved from sibling linear-bits checkout.
replace github.com/LinearBits/linear-bits/shared => ../../linear-bits/backend/shared
