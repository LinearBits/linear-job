package ingest

import (
	"context"
	"time"
)

type listingPage struct {
	jobs       []RawJob
	raw, total int
	partial    bool
}

// Some providers omit the total on later pages and use zero for unknown.
func positiveListingTotal(total int) int {
	if total <= 0 {
		return -1
	}
	return total
}

// Raw rows advance the provider cursor. Only accepted postings satisfy the
// reported total. A variable-size feed (size zero) stops on no new jobs.
func readListingPages(ctx context.Context, capPages, size int, gap time.Duration, read func(offset, accepted int) (listingPage, error)) ([]RawJob, bool, error) {
	var jobs []RawJob
	total, offset := -1, 0
	for page := 0; page < capPages; page++ {
		if err := ctx.Err(); err != nil {
			return jobs, false, err
		}
		if page > 0 && gap > 0 && !sleepOrDone(ctx, gap) {
			return jobs, false, ctx.Err()
		}
		batch, err := read(offset, len(jobs))
		if err != nil {
			return jobs, false, err
		}
		jobs = append(jobs, batch.jobs...)
		if batch.partial {
			return jobs, false, nil
		}
		total = max(total, batch.total)
		offset += batch.raw
		if total > 0 && len(jobs) >= total {
			break
		}
		if (size > 0 && batch.raw < size) || (size == 0 && (len(batch.jobs) == 0 || total == 0)) {
			break
		}
	}
	return jobs, listingComplete(total, len(jobs)) && (total > 0 || offset == 0), nil
}
