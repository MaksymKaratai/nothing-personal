# Nothing Personal

Buy the city. Bankrupt your friends.

Start with [the coordinator](docs/implementation/00-Start-Here.md) and the assigned unit. Metro Market is the default map. The 0.3 session and game rules override older architecture examples. Preserve unrelated changes. Keep one unit per branch and PR. Do not publish, push, or deploy without authorization.

## Bootstrap and dependencies

- Use the Node version pinned in .node-version and the exact pnpm version in package.json. Use Python 3 for the design checker. Run `pnpm run verify:deps` and `pnpm run verify:design` from the repository root. Application scaffolding begins in unit 02. Preserve these scripts and the policy when adding the app.
- Use pnpm exclusively. Commit pnpm-lock.yaml. Add exact registry versions with `pnpm add --save-exact --ignore-scripts` and use -D for development tools. Review the lockfile and run verify:deps before executing installed tools or explicitly approved builds.
- Require ten days (14,400 minutes) since publication, known timestamps, no trust downgrades and lockfile revalidation. Keep public npm registry dependencies only. Reject git, URL, directory, alternate registry, and unsigned or skipped dependencies. Never weaken policy to get a passing build. Investigate missing signature coverage. Registry signatures do not establish code safety or author provenance.
- Never run unreviewed install scripts. Keep the build allowlist empty until a specific package version and its scripts are reviewed. In unit 02 make verification the first CI check after toolchain setup, before dependency builds or tests. Never put secrets, private invites, saves, TURN keys, or local credentials in source or the Pages bundle.

## Engineering boundaries

- React, Vite and strict TypeScript. Keep domain decisions pure and use integer credits. Record one d20 outcome per movement. Replay committed events without fresh randomness or local clock reads.
- Keep session, transport, UI and IndexedDB adapters separate. A fixed host is for internal testing only. Finish 10 before 09. Require quorum for takeover and preserve the two-minute gameplay pause.
- Keep textual actions, keyboard navigation and reduced motion functional. Test deployment under /nothing-personal/. Keep the raw design input unchanged and import its data and art into the game during unit 02.
- Add unit tests for changed logic and integration tests across affected boundaries. Run applicable build, lint, typecheck, unit, integration and browser suites before review. Explain any genuinely inapplicable checks. Report missing evidence honestly.

## Completion

Follow the unit's completion gate. Run one fresh independent read-only review after checks pass. Share the requirements, baseline and changed tree without previous conversations or review reports. Fix critical findings and worthwhile simple issues. Explain deferred noncritical items. Stop when no changes are needed. After edits, retest and request a fresh review up to three reviews total. After the third, fix and test remaining critical issues without a fourth review. Report tests, review count, residual risks and any unreviewed final changes. Never claim completion with critical issues, failing required checks or a missing independent review.

## Working roles

Open only the role that applies. Each role links to its procedures in plain Markdown. If your tool lacks skill discovery, follow the links directly.

- [Manager](agents/manager.md) coordinates implementation, verification and pull requests.
- [Implementer](agents/implementer.md) owns a scoped change and its tests.
- [Reviewer](agents/reviewer.md) performs an independent read-only review.

These descriptions grant no permissions. Select available models and enforce access controls in the host tool. Keep provider configuration outside shared procedures.
