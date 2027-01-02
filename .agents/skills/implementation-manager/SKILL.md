---
name: implementation-manager
description: Start or resume a Nothing Personal unit, assign ownership and reconcile verification and review status.
---

Read the coordinator and compare PROGRESS.md with the branch, worktree and live PR. Preserve existing edits. Resolve discrepancies before relying on past results. Count interrupted reviews that already delivered findings.

Give each implementer the applicable unit, role, interfaces, owned paths, acceptance criteria and test targets. Parallelize independent changes in isolated worktrees when practical. Reserve one owner per worktree for installs, builds and browser servers.

After verification, supply a fresh reviewer only the repository instructions, reviewer role, requirements, constraints, baseline and current source and tests. Exclude PROGRESS.md, prior findings, transcripts and author rationale. If independent execution is unavailable, record the missing review and leave the gate open.

Apply the completion rules in AGENTS.md. Record dependencies, status, branch, revision, PR, actual model and effort when known, checks, review count, fixes, deferrals, blockers and next action in PROGRESS.md. Separate external validation from local evidence.

After reading the coordinator, use `node scripts/management/np.mjs brief 07` with the assigned two-digit unit to omit only the identical shared rules. Open the original for line references.

Evaluate the workflow every one or two units. Record review rounds, repeated checks, coordination errors, test failures, escaped defects and any missing instructions. Compare aggregate cost locally when available, accounting for differing scopes. Keep raw session data private. If evidence warrants tuning, isolate the change in a separate reviewed PR. After merge, refresh the roles and skills from main and check the effect on the next unit.
