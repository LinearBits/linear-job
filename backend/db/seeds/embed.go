// Package seeds supplies the employer catalog for local and embedded Jobs installations.
package seeds

import _ "embed"

//go:embed jobtrace_seed.sql
var Companies []byte
