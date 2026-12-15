# Linear Jobs source release checklist

Keep integrated source and working history private. Record evidence privately for the exact proposed distribution. Approval to change licensing does not authorize publication.

## Rights and contents

- [ ] Record the repository, commit, host revision, files, artifact hashes and intended audience. Confirm ownership, contributor permissions and third-party rights against the [license map](LICENSE-MAP.md) and [contributor agreement](CLA.md).
- [ ] Preserve [BSL 1.1](LICENSE), [AGPL v3](LICENSE-AGPL), [Canvas terms](LICENSE-CANVAS.md), [NOTICE](NOTICE), package notices and [brand terms](TRADEMARKS.md) as applicable. Record first public BSL distribution and track conversion at the earlier of the stated Change Date or the fourth anniversary.
- [ ] Check for prior grants and verify rights to the combined work. Keep all required corresponding source and network source offers. Exclude uncleared material and test the resulting build in a clean checkout.
- [ ] Review the [résumé Canvas paths](LICENSE-MAP.md#canvas) and the imports in `web/apps/jobs/shell/resumes/studio/StudioStage.tsx`. Test the editor and export with any excluded features removed.
- [ ] Use synthetic postings, applicants, résumés and employer records. Exclude application history, tokens, provider responses, production feeds and restricted forms. Exercise the application flow locally without contacting an employer or submitting a real application.
- [ ] Verify the [attributions](ATTRIBUTIONS.md), worker and extension licenses, generated database adapters and the pinned host migrations. Confirm no state-agency documents or private feed data are bundled without permission.

## GitHub publication

- [ ] Prepare a reviewed snapshot with clean history. Inspect the archive, intended branches, tags, LFS objects, issue attachments, past releases and downloads. Scan for secrets and sensitive data, resolve findings and verify [private reporting](SECURITY.md) works.
- [ ] Test the [setup instructions](README.md) against the selected host and verify the packaged notices. Record the source digest and test results.
- [ ] Obtain explicit owner authorization for the exact revision, audience, visibility and artifacts before publication. A release tag or license change alone grants no such authorization.
