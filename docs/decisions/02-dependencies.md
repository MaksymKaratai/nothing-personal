# Unit 02 dependency review

Reviewed on 2027-01-01 using Node 26.15.1 and pnpm 12.31.0. The npm publication dates below come from `pnpm view <name> time`. Every selected direct package had a stable release in the preceding four months, no deprecation warning and compatible engine and peer constraints on this toolchain.

| Pin | Published (UTC) | License | Use |
| --- | --- | --- | --- |
| react and react-dom 19.3.1 | 2026-10-14 | MIT | Browser UI and matching renderer |
| zod 4.6.7 | 2026-10-12 | MIT | Validate external data at runtime and build time |
| @types/node 26.6.12 | 2026-12-10 | MIT | Node 26 tool and test declarations |
| @types/react 19.3.4 and @types/react-dom 19.3.0 | 2026-12-14 and 2026-09-09 | MIT | React 19 JSX and renderer declarations |
| typescript 7.1.2 | 2026-12-17 | Apache-2.0 | Strict type checking |
| vite 8.4.5 | 2026-12-21 | MIT | TSX development server and production bundle |
| @biomejs/biome 2.6.11 | 2026-12-12 | MIT OR Apache-2.0 | Static linting |
| vitest 5.1.2 | 2026-11-25 | MIT | Unit and integration tests with fake timers |
| fake-indexeddb 6.2.9 | 2026-12-04 | Apache-2.0 | Isolated IndexedDB tests in Node |
| @playwright/test 1.66.1 | 2026-12-17 | Apache-2.0 | Browser checks against the project subpath |

Only React, React DOM and Zod are direct runtime dependencies. Preserve MIT notices for them and React DOM's scheduler in any distributed bundle. Development dependencies include MPL-2.0 Lightning CSS. Browser binaries installed separately by Playwright fall outside the npm registry signature check.

All 125 lockfile resolutions use SHA-512 integrity. The frozen, scripts-disabled install passed the existing release-age, trust and registry policies with no build allowances. Registry signatures verified for 125 of 125 packages. `pnpm audit` found no known vulnerabilities on the review date. These checks do not establish author provenance or rule out malicious code. Recheck the lockfile and advisories on updates.
