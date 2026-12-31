package config

import (
	sharedconfig "github.com/LinearBits/linear-bits/shared/config"
	"github.com/LinearBits/linear-bits/shared/migrate"
)

// MigrationModules returns the configured MIGRATION_MODULES selector for
// Linear Jobs standalone migrations.
func MigrationModules() string {
	return sharedconfig.String(migrate.ModulesEnv)
}
