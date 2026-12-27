// Command gen writes the policy rule table to rules.json (go generate).
package main

import (
	"fmt"
	"os"

	"github.com/LinearBits/linear-job/jobs/policyrules"
)

func main() {
	const out = "rules.json"
	if len(os.Args) > 2 || (len(os.Args) == 2 && os.Args[1] != out) {
		fmt.Fprintln(os.Stderr, "usage: gen [rules.json]")
		os.Exit(2)
	}
	data, err := policyrules.JSON()
	if err == nil {
		err = os.WriteFile(out, data, 0o600)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "policyrules:", err)
		os.Exit(1)
	}
}
