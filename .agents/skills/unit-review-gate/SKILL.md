---
name: unit-review-gate
description: Independently inspect a verified Nothing Personal unit for correctness, integration risks and missing regression coverage.
---

Require a clean review context. If previous reviews or author explanations are present, request a fresh reviewer. Exclude tracking records and prior reports from inspection.

Compare the baseline with the complete assigned change, including new files. Start with a scoped file summary. Trace affected callers and tests against the applicable rules. Probe high-risk boundaries independently, including failure paths. Avoid installs or shared server changes. Request isolated reproduction evidence when a probe requires writes.

Report severity, file and line, impact, recommended correction and relevant regression case for each finding. State coverage gaps and unverified assumptions. If clean, say so briefly. Leave review counting and the three-review cap to the manager under AGENTS.md.
