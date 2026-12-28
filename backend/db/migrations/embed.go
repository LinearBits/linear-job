// Package migrations embeds the Linear Jobs SQL migration files (`jobs/*.sql`).
package migrations

import (
	"embed"
	"io/fs"
)

//go:embed jobs/*.sql
var rawFS embed.FS

// FS returns an fs.FS rooted at the directory containing `jobs/*.sql`.
func FS() fs.FS {
	return rawFS
}
