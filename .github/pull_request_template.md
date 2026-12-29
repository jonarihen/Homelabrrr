<!-- Rules: CLAUDE.md, "Project workflow". Remove sections that do not apply.
     Start with the issues, one keyword each: "Fixes #NUMBER, fixes #NUMBER". Or: "Part of #NUMBER" -->

## What and why

<!-- What changes, for whom, and why. Include behaviour that changes for existing users. -->

## Before and after

<!-- Required for every UI change. Same screen, demo data and window size.
     Link images by commit SHA: https://raw.githubusercontent.com/jonarihen/Homelabrrr/<sha>/docs/screenshots/... -->

| Before | After |
| --- | --- |
|  |  |

## Before deploying

<!-- Merging deploys to production right away. What must be done first? Environment variables, Proxmox privileges, slow migrations. -->

## Testing

<!-- What ran and the result. What was not tested, such as a live Proxmox or FortiGate? -->

- [ ] Lint, tests and build pass for every package touched
- [ ] Changelog entry with a screenshot, if a user can notice the change
- [ ] README, `.env.example` and CLAUDE.md are up to date
