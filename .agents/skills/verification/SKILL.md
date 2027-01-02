---
name: verification
description: Run the Nothing Personal pre-review checks and retain concise evidence for the exact revision under test.
---

Coordinate one full run on a stable tree. Account for staged, unstaged and new files. An unchanged HEAD alone cannot prove the tree stayed unchanged.

Run the repository dependency and design checks first. Use pnpm run with lint, typecheck, test, test:integration, build and test:e2e as applicable. Include unit-specific checks. Explain omissions. Preserve failure exit codes and keep full logs private outside Git.

Return step outcomes, counts and the first relevant error with its local log path. Inspect further excerpts as needed. Fix failures before review and rerun affected checks after edits. Distinguish simulated networking from independent device and network trials.

From the repository root, `node scripts/management/np.mjs gate` runs the common checks and prints the private log directory. Handle any additional unit requirements separately.
