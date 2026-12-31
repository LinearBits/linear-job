package jobdb

import (
	"slices"
	"testing"
)

func TestResolveMigrationModules(t *testing.T) {
	got, err := ResolveMigrationModules("")
	if err != nil {
		t.Fatalf("ResolveMigrationModules default: %v", err)
	}
	if !slices.Equal(got, []string{"base", "jobs"}) {
		t.Fatalf("default modules = %v, want [base jobs]", got)
	}

	shop, err := ResolveMigrationModules("shop")
	if err != nil {
		t.Fatalf("ResolveMigrationModules(shop): %v", err)
	}
	if !slices.Equal(shop, []string{"base", "identity", "platform", "erp"}) {
		t.Fatalf("shop modules = %v, want [base identity platform erp]", shop)
	}

	if _, err := ResolveMigrationModules("nonexistent_module"); err == nil {
		t.Fatal("expected error for unknown migration module")
	}
}
