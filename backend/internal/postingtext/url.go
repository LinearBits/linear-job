package postingtext

import "github.com/LinearBits/linear-bits/shared/textutil"

// CanonicalizeApplyURL normalizes an apply URL for cross-source deduplication.
func CanonicalizeApplyURL(raw string) string { return textutil.CanonicalizeURL(raw) }
