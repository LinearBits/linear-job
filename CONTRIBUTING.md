# Contributing to linear-job

Thank you for helping improve `linear-job`.

## Propose a change

1. Fork the repository and branch from `main`.
2. Install the required toolchain (Node.js `24.19.0` where applicable) and dependencies.
3. Make focused, clean edits with tests covering any changed behavior.
4. Verify everything passes cleanly:

```bash
node scripts/check-arch.mjs
go -C backend vet ./...
go -C backend test -short ./...
```

5. Open a pull request describing what changed, why, and how it was tested.

## Contributor agreement

Before your first pull request can merge, you sign the [LinearBits Contributor Assignment Agreement](CLA.md) by posting the comment the CLA bot asks for. It assigns the copyright in your contribution to LinearBits and grants you back a license to use your own work. LinearBits can then keep the project open source and also offer it under commercial terms. If you contribute for an employer, make sure you are allowed to sign for it.

Check the [license map](LICENSE-MAP.md) and preserve notices for third-party code and separately licensed material.

Mark anything you did not write yourself with its source and license. Do not submit material you do not have the right to contribute.

## Conduct and security

Everyone participating follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security vulnerabilities privately via [SECURITY.md](SECURITY.md).
