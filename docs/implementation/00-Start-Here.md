# Nothing Personal | Implementation coordinator

**1 January 2027 · Planning baseline · Private games for 2–6 friends**

Start with connectivity and deterministic gameplay in parallel. The fixed-host prototype is internal only. Require verified host migration before friends play.

![Metro Market board](previews/Nothing-Personal-board.png)

![Permit examples](previews/Nothing-Personal-cards.png)

## How to use this package

Hand an agent one numbered Markdown file and the repository with its prerequisites merged. This directory includes the updated design and original architecture under inputs/ for bootstrap. All unit briefs carry their own working rules, boundaries, test obligations and review fallback. Source section numbers are traceability aids. Follow the revised policy over historical sources.

| Unit | Depends on | Deliverable |
|---|---|---|
| [01 · Baseline](01-baseline.md) | — | Record conflicts, defaults and unresolved decisions |
| [02 · Foundation](02-foundation.md) | 01 | Build, content validation and shared interfaces |
| [03 · Connectivity](03-connectivity.md) | 02 | Invite experiment across real networks |
| [04 · Turn engine](04-turns.md) | 02 | Reproducible movement, decks and phase transitions |
| [05 · Economy](05-economy.md) | 04 | Complete legal actions and end conditions |
| [06 · Local table](06-table.md) | 05 | A complete pass-and-play match |
| [07 · Online table](07-online.md) | 03, 06 | Internal Pages prototype |
| [08 · Recovery](08-recovery.md) | 07 | Durable saves, retry and reconnect |
| [09 · Game night](09-pilot.md) | 10 | Private pilot and balance evidence |
| [10 · Consensus](10-consensus.md) | 08 | Independently tested resilient session mode |
| [11 · Release](11-release.md) | 09, 10 | Failover, recovery drills and supported release |

## Delivery order

1. Open 01–02 first. Then run 03 alongside 04–06. The network experiment can use a tiny counter. The first engine demo should be the worked crossing in 04.
2. **Local and remote prototypes** — 06 → 07 → 08. These are internal builds. Do not invite the group yet.
3. **Required sequence** — 08 → 10 (majority replication and host takeover) → 09 (friends beta) → 11 (release). IDs remain stable for existing references.
4. Keep each unit in reviewable changes. Link the source section, rule decisions, touched modules, automated checks and manual evidence. Record build ID, seed or sanitized trace and actual result for failures. Mark a unit complete only after its exit checks pass. A failed external service test blocks online promotion only.

## Scope control

Keep GitHub Pages, a single repository, original Metro Market content and no central game database. Use PeerJS for signaling and STUN for the baseline. Relay costs require a separate decision. Do not provision paid infrastructure as part of a prototype. Defer bots, public matchmaking, chat, accounts, dynamic voters, anti-cheat, custom art packs and house rules. No estimates assume an existing codebase or team size.

**Verified now** — Source and archive review, structural checks and technical documentation review. All play sessions, browser tests, provider evaluations and failure drills below are planned work. The included Python script checks the supplied baseline only. It reports layout risks without requiring a renderer.

## Nothing Personal · release 0.3

**Buy the city. Bankrupt your friends.** Use Nothing Personal for the game, nothing-personal for the repository and npm package, and Metro Market for the default map. Show Create game and Join game on the landing screen. Keep action labels factual. Optional flavor lines follow the actual outcome.

| Outcome | Secondary message |
|---|---|
| Bankruptcy | Nothing personal. Just business. |
| Rent collected | Friendship has its price. |
| Trade rejected | So much for mutual trust. |
| Sole winner | Congratulations. You're rich and alone. |

### One d20 per movement

Use one fair twenty-sided die. Each integer 1–20 has probability 5%. No special effect on 1 or 20. The player submits Roll without a value. The coordinator draws an unsigned byte via crypto.getRandomValues, retries bytes 240–255, then uses (byte % 20) + 1. Persist one outcome {kind: "d20", value: n} in the accepted entry. Reuse the same outcome on replay and retries. Reject fractional, missing, extra or out-of-range outcomes. Keep the original value for all service arrivals. Pin rules 0.3 and map ID in genesis, compatibility checks, manifests and saves. Reject older incompatible rooms with a readable error.

### Visual contract

Open art/board.svg or previews/Nothing-Personal-board.png. This shows the default setup. Art direction combines a printed travel poster, a riverside city, teal ink, warm ivory and gold. Use art/icons/Pxx.svg on the corresponding board space, property detail and trade rows. Use art/permits/Pxx.svg for the matching card. Keep ownership, modifiers and live charges in accessible text. The preview's 18 rounds and die showing 20 are examples. Replace them with the selected round limit and a neutral roll button before play. Display art/die-N.svg only after a result commits, announce “Rolled N on a d20” and allow reduced motion.

### Required checks

Test the 240 accepted byte values for exactly 12 occurrences of each result and retry the remaining 16. Enumerate 30 start positions × 20 results. Before any destination effect, position equals (start + n) % 30 and Hub pays once iff start + n >= 30. Test 29 + 1 → 0, 10 + 20 → 0, 0 + 20 → 20. Check 20 gives 60 or 140 service rent. From 0 roll 8 to Market Pulse, draw MARKET-06 and pay 56 at space 12 when both services belong to the same opponent. Verify identical value, path, rent and balance after reconnect.

Keep financial settings unchanged for the first pilot. Mean movement rises from 7 to 10.5. Over 18 ordinary rolls that is 189 expected spaces versus 126, excluding cards and holds. At a fixed 150 per circuit the long-run movement-only award rate rises from 35 to 52.5 per roll. Record actual awards, visits, service payments, insolvency and ending cash by seat count. Service landings can bias the roll distribution. If cash inflation dominates, separately playtest a 100-credit Hub award with synchronized card text and config. Never apply this variant silently.

## Session contract · revision 3

Build Nothing Personal on Metro Market for 2–6 trusted friends, React, strict TypeScript, Vite, Pages, PeerJS full mesh, IndexedDB and majority replication. No backend holding game state. Original game data is authoritative except for these overrides. Fixed-host builds through 08 are internal test fixtures. The friends build requires 10.

### Creation and clocks

Expose a labeled numeric purchase timeout in seconds at room creation. Default 60. Proposed validation is whole seconds 1–3600, no blank, decimal or silent coercion. Missing legacy setting defaults to 60 only in a versioned importer. Display to everyone, reset readiness on change and freeze purchaseSeconds in genesis, snapshots and exports. Start the full duration when PurchaseOpened commits. Immediate auction on insufficient funds or decline. At elapsed >= duration reject buy and commit exactly one auction. Each accepted bid resets its own 20 seconds. UI countdown is advisory. Freeze both clocks on pause and resume remaining time. Replays use recorded outcomes, never local time.

### Losing the host

The gameplay host runs the table. The internal Raft leader orders entries and can change immediately to preserve quorum. Changing that internal leader never skips the gameplay pause. Start with the creator as gameplay host. Send heartbeats every second. Proposed detection is channel close or five missed heartbeats. Locally disable input on suspicion. Commit HostLost(epoch, remainingClocks) once the majority side confirms loss. Start 120 seconds from this committed pause. No gameplay, spending or timeout resolution during the pause. Allow recovery, presence and host requests only.

Show a countdown, connection status and **Take host responsibility** to connected, authenticated, synchronized voting players. Clicking during grace registers a volunteer without shortening the pause. Accept one request per seat per epoch. If the original host reconnects and synchronizes before expiry, cancel requests and restore them. Otherwise at expiry choose the earliest committed still-eligible volunteer, falling back to the first eligible remaining seat in frozen turn order. Recheck availability at assignment. With no candidate remain paused and accept a later claim. Commit HostAssigned(epoch+1, seat) once, acknowledge and resume from saved clocks. A late former host rejoins as a player. Reject stale commands and competing assignments by epoch and phase. If the new host drops, start another handoff.

Only a majority may commit. Required counts for 2/3/4/5/6 voters are 2/2/3/3/4. No majority means wait, including two-player loss. Eliminated seats remain voters. Never skip the absent player's own required decision. Apply a distinct 180-second active-seat grace, then offer wait or save and leave. No automatic bankruptcy. During overlapping pauses only the host grace runs, then resume any active-seat grace. For grace failover checkpoint remaining milliseconds each second, resume conservatively from committed time after interruption and never elect a gameplay replacement early.

### Local save lifetime

Store room-scoped data in IndexedDB with expiresAt = lastGameplayCommitAt + 259200000 milliseconds UTC. Initialize at genesis. Refresh on a newly committed gameplay action only. Carry its timestamp as committed metadata and preserve it across replay. Reads, exports, background heartbeats and idle timer checkpoints do not extend it. Treat now >= expiresAt as expired. Inject wall time for retention tests and monotonic time for countdowns. Show the local expiry and offer manual export. Browser data can disappear sooner. Exported files remain under player control.

Check before list, load, resume and writes, at startup, on foreground and periodically while open. Index rooms by expiresAt. At expiry reject access and stale callbacks, notify other tabs, close the local session and atomically delete only that room's log, snapshots, receipts, settings, directory, credentials, keys and voting records. If cleanup fails keep access blocked and retry. Closed browsers cannot schedule exact deletion. Never reuse an expired voter identity with blank durable state. Require fresh genesis and explicit recovery from an export if the original quorum cannot return. Never let a stale tab recreate an expired room.

## Shared implementation conventions

From the repository root use pnpm run verify:deps after initial scaffolding, then pnpm run lint, pnpm run typecheck, pnpm test, pnpm run test:integration, pnpm run build and pnpm run test:e2e. Unit 02 creates these scripts. Run browser tests on a local preview under the repository base path. Use Vitest fake clocks, deterministic supplied outcomes, isolated Playwright contexts and room-scoped IndexedDB. Keep production keys and private invites out of fixtures.

Use Intent {room, actor, id, expectedRevision, action} inside an authenticated envelope {protocolVersion, hostEpoch, payload}. Return a typed rejection or Entry {index, term, intent, outcomes, events, committedAtUtcMs}. The coordinator supplies the recorded UTC timestamp as proposal metadata. Apply it only on commitment. Pure decide and apply functions own game changes. Session handles ordering and timers. Subscribe UI to projections only. Deduplicate on room, actor and ID before checking revision. No effect on rejected commands. Inject clocks and transport. Test doubles must not leak into the production bundle.

## Completion gate

Use $unit-review-gate or follow the same procedure below.

1. Implement the unit and cover its acceptance criteria with applicable unit and integration tests. Compile, typecheck, lint, build and run the required tests. Fix failures before requesting review. For non-code work validate the applicable artifacts instead. Test retries do not count as reviews.
2. Run one independent review in a fresh read-only session with no inherited context (fork_turns="none" when available). Give each reviewer only the requirements, project instructions, baseline, current changes and tests. Exclude earlier reviews and author commentary. Ask for severity, location, impact and reproduction for each finding. Review all acceptance criteria on every pass. Reviewers must not launch further reviews. If independent review is unavailable, report it as pending.
3. Verify the findings. Fix all confirmed critical issues. Choose easy, low-risk noncritical fixes where worthwhile. Defer costly or low-value noncritical findings with a brief reason. If there are no critical issues and no changes to make, finish immediately, even on review one.
4. After any fixes, add regression coverage where appropriate and rerun the build and required tests. Once green, request a new fresh-session review only if fewer than three reviews have run. Count the initial review and at most two follow-ups per unit. Never start a fourth review or reset the count after fixes.
5. After review three, still fix critical findings and rerun checks. Verify those fixes with targeted tests and report that final edits were not independently re-reviewed. Finish if required checks pass, acceptance criteria are met and no critical issues remain. Otherwise report the blocker. Deferred noncritical findings alone never block completion.
6. Record the review count, distinct session references, checks, fixes, deferred items and final status outside the reviewer inputs.
