package jobs

import (
	"context"
	"time"
)

func (r *Repository) readMailExportBatch(
	ctx context.Context,
	firstPageSQL, nextPageSQL string,
	pid any,
	hasCursor bool,
	lastReceivedAt time.Time,
	lastID int64,
	batchLimit int,
) ([]MailExportRow, time.Time, int64, error) {
	var (
		rows interface {
			Next() bool
			Scan(dest ...any) error
			Err() error
			Close()
		}
		err error
	)
	if !hasCursor {
		rows, err = r.db.Pool().Query(ctx, firstPageSQL, pid, batchLimit)
	} else {
		rows, err = r.db.Pool().Query(ctx, nextPageSQL, pid, lastReceivedAt, lastID, batchLimit)
	}
	if err != nil {
		return nil, time.Time{}, 0, err
	}
	defer rows.Close()

	batch := make([]MailExportRow, 0, batchLimit)
	var tailAt time.Time
	var tailID int64
	for rows.Next() {
		var (
			id  int64
			row MailExportRow
		)
		if err := rows.Scan(&id, &row.ReceivedAt, &row.Direction, &row.From, &row.To, &row.Subject, &row.Label,
			&row.Tag, &row.Archived, &row.Application, &row.Body); err != nil {
			return nil, time.Time{}, 0, err
		}
		batch = append(batch, row)
		tailAt = row.ReceivedAt
		tailID = id
	}
	if err := rows.Err(); err != nil {
		return nil, time.Time{}, 0, err
	}
	return batch, tailAt, tailID, nil
}
