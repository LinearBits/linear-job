// Command gen writes the policy rule table to rules.json (go generate).
package main

import (
	"fmt"
	"os"

	"github.com/LinearBits/linear-job/jobs/policyrules"
)

func main() {
	out := "rules.json"
	if len(os.Args) > 1 {
		out = os.Args[1]
	}
	data, err := policyrules.JSON()
	if err == nil {
		err = os.WriteFile(out, data, 0o644)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "policyrules:", err)
		os.Exit(1)
	}
}
