# Contributing to Linear Jobs

Thank you for helping improve `linear-job`.

## Propose a change

1. Clone `linear-bits`, `linear-erp` and this repository side by side, and install Node.js `24.19.0` and Go `1.26.11`. The [development guide](docs/DEVELOPMENT.md) has the commands.
2. Create a topic branch from `main`.
3. Make a focused change with tests for any behavior you change. Update the matching [document](docs/README.md) too.
4. Run the checks:

```bash
make check
npm --prefix ../linear-bits/web run test:jobs -- <file>
npm --prefix ../linear-bits/web run typecheck
```

The last two are for web changes and need `make -C ../linear-bits install` once. If you changed database code, also run the [integration tests](docs/DEVELOPMENT.md#integration-tests).

5. Open a pull request describing what changed, why, and how it was tested.

## Contributor agreement

Before your first pull request can merge, you sign the [LinearBits Contributor Assignment Agreement](CLA.md) using the acceptance instructions in the agreement. It assigns the copyright in your contribution to LinearBits and grants you back a license to use your own work. LinearBits may license contributions under source-available, open-source or commercial terms. Check the [application scope](LICENSE-MAP.md#application-code) and identify third-party code and prior grants in your pull request. If you contribute for an employer, make sure you are allowed to sign for it.

If no bot responds, follow the **How to accept** section of [CLA.md](CLA.md) and link to your acceptance comment or arrange a paper signature as described there. Maintainers verify the agreement before merging a contribution.

Check the [license map](LICENSE-MAP.md) and preserve notices for third-party code and separately licensed material.

Mark anything you did not write yourself with its source and license. Do not submit material you do not have the right to contribute.

## Conduct and security

Everyone participating follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security vulnerabilities privately via [SECURITY.md](SECURITY.md).

## Review and merge

Open a focused pull request against `main`. Use a title that will make sense in the commit history. Link the issue, explain the trade-offs and include the checks you ran, their results and any gaps.

- A [code owner](.github/CODEOWNERS) reviews the change. A new change to the diff dismisses stale approvals.
- Resolve review conversations before merging. If an administrator is the only eligible reviewer and wrote the change, they can use the review exception on the pull request and record the reason there.
- Squash the pull request into one commit. GitHub removes the merged branch in this repository. Direct pushes, force pushes and deletion of the default branch are blocked.
- Treat `v*` and `release/*` tags as permanent. Publish a new version to correct a release.

See [Support](SUPPORT.md) for questions, the [code of conduct](CODE_OF_CONDUCT.md) for participation standards and the [security policy](SECURITY.md) for confidential reports.
