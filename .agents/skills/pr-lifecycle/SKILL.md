---
name: pr-lifecycle
description: Track Nothing Personal pull requests, monitor checks and verify an authorized merge against the reviewed revision.
---

Match the branch and repository to the actual PR number. Use gh pr list with selected JSON fields for a compact inventory. Record the full reviewed head SHA. Use gh pr checks NUMBER --watch for unattended waiting and retain verbose output locally.

Recheck head, base, required jobs, review decision, draft status and branch rules immediately before merge. Missing or skipped required checks are incomplete. A new head invalidates prior verification. Resolve changes through the project gates.

Only act within explicit authorization. Use gh pr merge with --match-head-commit and the reviewed SHA for an authorized merge. Never infer an exception from account privileges. Verify the merged state and resulting commit before updating PROGRESS.md. Deployment requires separate authorization.

For this repository, `node scripts/management/np.mjs prs` summarizes recent PRs. Use `node scripts/management/np.mjs pr NUMBER --wait` for compact monitoring of one head. Both commands are read-only. Check the live PR for any new requirements.
