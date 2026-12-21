# Linear Jobs documentation

Every document in this repository, by what you want to do. Each topic has one home; other pages link
to it.

## Guides

| Document | Read it for |
| --- | --- |
| [README](../README.md) | What Jobs does, and the shortest path to a running copy |
| [Development](DEVELOPMENT.md) | Setup, run modes, tests, database changes, continuous integration and troubleshooting |
| [Configuration](CONFIGURATION.md) | Every environment variable: name, default and purpose |
| [Architecture](ARCHITECTURE.md) | How each feature behaves, the rules behind it, and where the code is |

## Folder guides

| Document | Covers |
| --- | --- |
| [Backend](../backend/README.md) | Go packages, how a request is handled, and where to add a route or query |
| [Web](../web/README.md) | App layers, routes, styles and import rules |
| [Operator console](../web/jobsPlatform/README.md) | The Jobs tab of the host's admin area |
| [Scripts](../scripts/README.md) | Architecture checks and the company directory export |

## Contributing and policy

| Document | Covers |
| --- | --- |
| [Contributing](../CONTRIBUTING.md) | How to propose, test and merge a change |
| [Agent contract](../AGENTS.md) | Rules for automated contributors and the boundaries between repositories |
| [Support](../SUPPORT.md) | Where to ask for help |
| [Security policy](../SECURITY.md) | How to report a vulnerability privately |
| [Code of conduct](../CODE_OF_CONDUCT.md) | Participation standards |
| [Release checklist](../RELEASE_CHECKLIST.md) | Checks before publishing source |

## Licenses and notices

| Document | Covers |
| --- | --- |
| [License map](../LICENSE-MAP.md) | Which license applies to which files |
| [Business Source License 1.1](../LICENSE) | Terms for the application code |
| [AGPL version 3](../LICENSE-AGPL) | The license covered versions convert to |
| [Canvas terms](../LICENSE-CANVAS.md) | Terms for the résumé canvas components |
| [Commercial license](../COMMERCIAL-LICENSE.md) | Production use beyond the public grant |
| [Contributor agreement](../CLA.md) | What contributors sign |
| [Notice](../NOTICE), [third-party notices](../ATTRIBUTIONS.md), [trademarks](../TRADEMARKS.md) | Credits and marks |

## Documents in other repositories

| Document | Covers |
| --- | --- |
| [LinearBits architecture](https://github.com/LinearBits/linear-bits/blob/main/docs/ARCHITECTURE.md#jobs) | The host's side of the integration |
| [LinearBits development](https://github.com/LinearBits/linear-bits/blob/main/docs/DEVELOPMENT.md) | Host setup, ports and local accounts |
| [LinearBits testing](https://github.com/LinearBits/linear-bits/blob/main/docs/TESTING.md) | Host test lanes and disposable databases |
| [LinearBits deployment](https://github.com/LinearBits/linear-bits/blob/main/docs/DEPLOYMENT.md) | Releasing the server that contains Jobs |
| [Feature flags](https://github.com/LinearBits/linear-bits/blob/main/docs/FEATURE-FLAGS.md#jobs-module-flags) | The flags that open and close Jobs features |
| [Job Companion API](https://github.com/LinearBits/linear-browser-extension/blob/main/extensions/job-companion/API.md) | The contract between the browser extension and this backend |

## Images

| Folder | Contents |
| --- | --- |
| `docs/showcase/` | README cover, icons and the three-step illustration, plus two screenshots of the former job board and salary explorer |
| `docs/screenshots/` | Full-page captures of the former job board. No document uses them |

## Keeping documents current

- Change the document in the same pull request as the behavior.
- Put feature behavior in Architecture, commands in Development and variables in Configuration.
- Keep headings stable. Other documents and repositories link to them.
- Describe what the code does now. Leave plans and dated status out.
