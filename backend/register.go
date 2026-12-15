package jobhub

import (
	// The privacy plan registers itself, so account erasure and export cover
	// the Jobs tables whether or not the runtime is mounted.
	_ "github.com/LinearBits/linear-job/privacy"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Compile-time check that *Hub satisfies the open-source host contract.
var _ jobcontract.Runtime = (*Hub)(nil)

func init() {
	jobcontract.RegisterProvider(func(deps jobcontract.Deps, cfg jobcontract.Config) jobcontract.Runtime {
		return New(deps, cfg)
	})
}
