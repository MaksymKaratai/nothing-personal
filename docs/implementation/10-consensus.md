# 10 · Validate automatic coordinator migration

## Assignment

**Prerequisites** — 08 durable log, 07 session port and 03 full mesh.

**Deliver** — src/session/consensus, worker bridge, host role reducer, claim UI, simulator and Go tests. Run go test ./... in the Go module.

Implement this scope in the supplied checkout. Reuse merged dependencies. Do not require earlier chat history. For missing external credentials use mocks for automated coverage and report live checks as pending. Keep all unrelated files unchanged.

**Unit checks** — Use virtual time at 119999 and 120000 ms, two claimants, departing claimant, no volunteers, old epoch, duplicate timeout, internal leader change and returning host.

**Integration checks** — Four browser contexts lose host during purchase and auction. Confirm exactly one assignment, no charges while paused, identical balances and preserved clocks. Exercise minority isolation, 2–2 split, healing and loss of expired voters.


Integrate the consensus adapter into the online app before the pilot. Retain the development adapter for tests only. Start new rooms with majority replication from genesis.

1. Use [etcd Raft](https://github.com/etcd-io/raft) via a Go WebAssembly worker with RawNode and MemoryStorage backed by IndexedDB. Pin go.etcd.io/raft/v3 and the Go toolchain together. Build with GOOS=js GOARCH=wasm go build and ship matching wasm_exec.js. Keep all protocol operations serialized. Expose tick, step, propose, ready and advance through a typed worker bridge. For every Ready, atomically persist HardState, snapshot and replaced entry suffix, update the memory mirror, release outbound messages, apply committed entries in order and persist applied index with state, then Advance. Stop on failed storage. On restart restore snapshot, log, HardState and applied cursor before handling messages. Verify toolchain compatibility in CI. If the bridge fails, block promotion instead of substituting informal elections.
2. Bootstrap an identical immutable voter roster, keys, room ID and genesis digest on every device. Require all participants to acknowledge the same initial configuration before starting. Bind voting identity to its durable record. A wiped voter cannot restart with a blank term under the same identity. Eliminated seats keep voting.
3. Wrap the selected core in a deterministic adapter with inputs for ticks, authenticated messages, proposed entries and storage completion. Persist current term, vote and required log changes before sending dependent votes or success responses. Step down on higher terms. Reject stale candidates by log freshness. Reset election timers through the protocol.
4. Enforce previous-index and previous-term matching. Remove only conflicting uncommitted suffixes. Advance leader commitment by majority for current-term entries, bringing earlier entries with them. Apply once in index order. On election commit a current-term barrier before accepting new game actions. Resolve any outstanding intents by committed receipt. Start with one pending application proposal at a time.
5. Keep game decisions separate from protocol traffic. A leader proposes outcomes once. Verify proposed effects against the matching prefix. Never apply speculative events to the public table. Timed phases use replicated remaining-time checkpoints and generation IDs. After migration resume from the last committed checkpoint, invalidate old expirations and explain any extra seconds. Suspend gameplay without quorum while allowing election and repair traffic.
6. Build a seeded simulator with independent clocks, disk images and message queues. Inject loss, duplication, partition, delayed storage, tab suspension, crashes, simultaneous candidates and reordered delivery. Persist minimal failing traces. Assert one leader per term, one vote per voter per term, identical committed prefixes, monotonic application and equal state at equal applied index. Require eventual progress after stable majority connectivity and an available actor.

| Voters | Majority | May lose | Negative test |
|---|---|---|---|
| 2 | 2 | 0 | Either leaves |
| 3 | 2 | 1 | Isolated one |
| 4 | 3 | 1 | 2–2 split |
| 5 | 3 | 2 | Minority of two |
| 6 | 4 | 2 | 3–3 split |

**Exit D** — Demonstrate four peers losing a nonactive host who also leads replication between durable replication and client acknowledgment. Retry, verify one effect, reconnect the old leader and compare digests. Repeat before majority replication. An unacknowledged entry may survive or disappear. Acknowledged history must survive. Test a missing active coordinator separately because election can succeed while play remains paused.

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
