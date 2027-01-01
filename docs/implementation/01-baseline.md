# 01 · Freeze a working interpretation

## Assignment

**Prerequisites** — None. Use bundled inputs.

**Deliver** — docs/decisions.md and a mapping of source rules to regression IDs.

Implement this scope in the supplied checkout. Reuse merged dependencies. Do not require earlier chat history. For missing external credentials use mocks for automated coverage and report live checks as pending. Keep all unrelated files unchanged.

**Unit checks** — Run the supplied checker and verify the two SHA-256 values.

**Integration checks** — Walk through a 60-second purchase interrupted by host loss with 12 seconds left. The new host must restore 12 seconds.


**Inputs** — Nothing-Personal-design-pack.zip, README design v0.3 with normative rules v0.3 and config v0.3, plus game-high-level-architecture.md v0.1. These versions serve different purposes. Record each separately.

| Source | SHA-256 of reviewed file |
|---|---|
| ZIP | 6b632c2c7ea263d3a15bb69ab6c0ea36307b4283d0f77cbcdc94799a0db1d1a8 |
| Architecture | 0c60536ef7edde93c68baee661cc1815cfef47da3fd9744071dc7b7d22600ecc |

## Audit

The archive contains one README, five JSON files and 95 parseable SVGs. The 30 spaces include 17 businesses across six districts, three transit stops, two services, four event spaces and four civic or neutral spaces. Board references, district membership, business rent arrays, permit names and prices, and 20 event titles and descriptions passed the included checks. The art includes one board, 22 permits, 20 events, six markers, 20 d20 results, 22 separate property icons, one catalog and three stage icons. Numeric label presence cannot prove visual legibility.

The board uses 30 distinct numbered sectors. Verify touch targets and live overlays in the app. The shipped moves from the four event spaces cannot produce the specified event revisit. Test the loop guard using synthetic cards. MARKET-06 from 8 reaches service 12 and tests preservation of the roll.

## Decisions to record in docs/decisions.md

These are implementation proposals pending playtesting. Expose differences in the lobby and freeze them per session.

| Issue | Working choice | Reason or consequence |
|---|---|---|
| Host departure | Apply the 120-second policy below in every playable online room. | Fixed-host mode exists only for development. |
| Offline debt vs pause | Pause for missing active player. After 180 seconds show wait or save and leave. Disable automatic bankruptcy for beta and disclose this change to §4.7. | Avoid irreversible loss during outages. Keep voluntary bankruptcy. |
| Purchase | Default 60 seconds, configurable at creation. | Independent of auction and disconnect clocks. |
| Auction pass | Advisory pass, may re-enter. No early close. Start 20 seconds on opening and each valid bid. | No ambiguity when someone reconnects. |
| Trade interruption | Freeze other management while editing a submitted offer. Allow initiating player to cancel or end in final management. | Counter replaces the previous revision. |
| Inspection charge | Choosing pay invokes normal debt resolution. Skipping permits management and end only. | No roll after skip. |
| Reward duplication | Use config.hubAward once for MARKET-08. Assert effect.award matches at import and generate live text. | Prevent 300-credit payout or stale art. Dues come from board tile 6. |
| Hidden cards | Hide future order in UI, public history and diagnostics. Trusted peers can inspect replicated data and saves. | Strong secrecy requires a new architecture. |
| Balance | Keep supplied name, art direction and values provisionally. Default 18, allow unlimited and explicit positive round limits. | Do not silently ship special presets. |

**Exit** — Commit the source hashes, the working choices and a mapping from each decision to its lobby description and regression test. Revisit debt behavior before the first friends beta. Record selected adapters and any deployment limitations.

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

## Embedded original rule and UI reference · overrides above take priority

## 4. Rules — normative v0.3

### 4.1 Setup
1. The host sets the purchase timeout (default 60 seconds) and chooses player cap (2–6), round limit (default 18) and optionally unlimited rounds, and shares a private invitation. Freeze settings on start.
2. Each player chooses a unique marker and nickname. Host begins when everyone is ready.
3. Place players at Central Hub (index 0). Give each 1,050 credits. All permits are unowned, no upgrades or liens. The bank is an unlimited source/sink of virtual credits. Shuffle decks separately randomly; discard piles empty.
4. Randomly generate turn order once. Round 1 begins with the first player. All other players can inspect public game state, bid in open auctions and respond to trades when authorized.

### 4.2 Turn sequence
1. Enter management: active player can upgrade, downgrade, pledge/redeem permits and propose trades. If visiting Civic Office from a prior turn, resolve the inspection hold first (see 4.5).
2. Roll one d20 and move clockwise by the result, paying the Hub reward when crossing or landing on index 0. Show movement one space at a time.
3. Resolve arrival (including any chained movement, fee, rent, event or purchase decision). Use the original d20 result as arrival roll for all chained service visits.
4. When every mandatory action is resolved, enter final management. Active player can manage assets and initiate trades again.
5. End turn. Skip eliminated players. When the order wraps, increment round. If the round limit was just completed, score the match. End immediately if only one solvent player remains.

### 4.3 Acquisition and auction
An unowned business, transit stop or service offers the arriving player purchase at the listed price. If the player declines, cannot afford it, or times out, initiate an auction accessible to every solvent player (including the arriving player). Bid at least 10 credits, then in increments of at least 5. Bid must not exceed available cash. No upgrade, loan or trade during an auction; reserve current high bid. Each accepted bid restarts a 20-second timer. At expiration award the permit and deduct the winning bid together. No bids leaves it unowned. Ownership is public. Landing on one's own permit incurs no charge.

### 4.4 Revenue and upgrades
When arriving on another player's active permit, transfer the appropriate rent immediately, subject to debt resolution. Active means owned and not pledged.

* Businesses: stage 0–3 rent as defined in the permit. Multiply by 1.25 when the owner has all businesses in that district active, rounding down to integer credits. The bonus applies at all stages.
* Transit: 22 / 48 / 82 credits for one / two / three active transit permits owned by the recipient.
* Services: original arrival d20 result × 3 for one active service; × 7 if the recipient owns both active services. No additional reroll.
* Pledged permit: no rent; cannot contribute to a complete district or network. No purchase offer.
* Upgrade: owner must own every permit in that district active; upgrade any business by one stage by paying its upgradeCost. There is no physical building supply. Any business may reach stage 3 independently. District development is not required to be even.
* Downgrade: remove one stage and refund floor(upgradeCost × 0.5), in descending order. Available in management or to raise mandatory debt funds. A district can lose active status after financing/trading; existing upgrades remain if rules allow it, and can be sold, but no further upgrades until restored.
* A business with any upgrades cannot itself be transferred or pledged until reduced to stage 0. Other businesses in its district may be traded or pledged; remaining upgrades remain effective without district bonus.

Worked example: Lockside Café costs 80; stage 0 rent 10; stage 1 rent 20. If the owner also holds Canal Bookshop active, stage 1 rent is floor(20 × 1.25) = 25. A visit to an owner's two active service network with roll 8 costs 56.

### 4.5 Non-purchasable spaces

| Space | Effect |
|---|---|
| Central Hub (0) | 150 credits on clockwise crossing or landing, exactly once per crossing; no extra effect on arrival |
| City News | Draw the next city card and apply its effect |
| Market Pulse | Draw the next market card and apply its effect |
| Municipal Dues (6) | Pay the bank 65 credits |
| Civic Office (10) | Mark inspection hold; on next turn pay 45 to clear it and roll normally, OR clear it and forgo movement that turn. Management remains available after either choice. |
| Public Plaza (20) | No effect |

### 4.6 Cards and movement
Each deck uses independent shuffled draw/discard piles without replacement. On draw, reveal the card to all players, move it to discard after resolving effect, and never allow simultaneous unresolved draws. If the draw pile is empty, shuffle its discard before the next draw. Card effects are listed in events.json. The labels below identify the corresponding gameplay effects.

* receive / pay_bank: bank transfer of amount.
* receive_per_active_business / receive_per_active_transit: multiply amount by corresponding count.
* service_rebate: pay with/without amount based on ownership of at least one active service.
* business_support: pay below/otherwise according to active-business count.
* pay_per_stage: sum all stages owned × amount, including stages in incomplete districts.
* move_relative: positive steps clockwise, negative steps counterclockwise; clockwise crossings receive Hub reward, backwards crossings do not.
* move_next_type: search strictly ahead, wrapping; move to next matching tile, award Hub normally.
* move_direct: teleport to specified index without normal traversal; if awardHub is false, no reward.
* advance_hub: advance clockwise to Hub (one full circuit if already there) and collect configured Hub award exactly once; the award follows the selected game settings.
* On movement card, resolve the destination as a new arrival. If chained movement revisits a previously resolved event space, treat its arrival as no effect to prevent loops. Ordinary rent, fees and other results still apply. Complete the source card discard before resolving another card.
* All transfers and rewards use the current public ownership state at execution time. No keepable cards in v0.3.

### 4.7 Pledging, debt and bankruptcy
An owner may pledge an unpledged, stage-0 permit to the bank and receive its creditValue. Redeem by paying ceil(creditValue × 1.2); redemption restores rent immediately. A pledged permit may not be traded. All amounts are integers, no negative cash or fractional credit.

Mandatory charge:
1. Record the exact amount owed, payer and creditor. Freeze movement and optional spending.
2. If available cash covers it, pay in full. Otherwise enter debt state. Allow downgrades, new pledges, and direct sales of unpledged stage-0 permits back to the bank at creditValue; permit becomes unowned. Bank sale is a debt-only option. No trades, redemptions or purchases during debt.
3. Once cash covers the charge, automatically settle it. Bankruptcy is voluntary. Disconnection alone cannot trigger it.
4. On bankruptcy, pay remaining cash to creditor (player or bank). Cancel remaining debt; return all owned permits, liens and upgrades to the bank as unowned and unpledged at stage 0. No secondary auctions. Mark the player eliminated; they may spectate. If the creditor is the bank, cash goes to bank. If there is one surviving player, finish.

### 4.8 Trades
Only the active player can initiate during their management phases. One open offer at a time; includes cash and/or stage-0, unpledged permit IDs on either side. Other solvent player can accept, reject or counter with a replacement offer. No loans between players or future promises. A trade is only completed if both players still hold the offered assets and can afford the offered cash; both sides exchange their agreed assets together. Cancel trade if turn ends or initiating player cancels. No trade may create debt. Display change to district/network completion before acceptance.

### 4.9 Scoring and end
At the end of the final round, active players score cash + creditValue of each unpledged permit + floor(upgradeCost × 0.5) × stage for each developed business. Pledged permits contribute zero (bank could retain them); eliminated players rank below solvent players. Tie-break: cash on hand, then number of active businesses; otherwise shared victory. In unlimited mode, last surviving player wins. If only one solvent player remains at any earlier time, declare them winner immediately.

### 4.10 Optional variants (not MVP)
Short match (12 rounds); longer match (24 rounds); spectators; custom business names/district art; alternate balance presets. Don't silently enable house rules. Disclose the selected preset in the lobby.

## 5. UI and visual asset requirements

Use the packaged original board and card artwork as the visual reference. Players should be able to select board spaces and inspect all current card values, ownership and gameplay effects. Provide text alternatives for interactions and artwork.

**Art direction:** contemporary illustrated European city map, warm ivory background, deep teal typography, muted district colors, minimal iconography. Circular track; center city skyline. Identifiable colored markers have different geometric shapes as well as colors. Currency has text labels rather than banknote scans. Distinct from classic commercial property boards.

| Screen | Required interactions |
|---|---|
| Lobby | host invite/copy link, nicknames, unique marker, ready status, settings/start |
| Board | clockwise position, tile price, owner/pledge/stage markers, player markers, zoom/pan, accessible list view |
| Side panel | turn/phase/round, money, holdings, district completion, last roll, action buttons |
| Asset details | live purchase price, rent table, stage prices, pledged state, owner, allowed actions |
| Purchase | buy/decline, cash after purchase, auction countdown fallback |
| Event | reveal deck title, card text, resolved effect and continue |
| Auction | all bids, timer, available cash, quick bid, pass |
| Trade | two editable sides, cash/asset selection, preview, accept/reject/counter |
| Debt | total due, creditor, remaining shortfall, eligible liquidation/pledge, bankruptcy confirmation |
| End | ranking/net-worth calculation, log export, return to lobby |
| Reconnect | connectivity indicator, retry, join as same identity, current match status |

Additional visual assets and UI elements: responsive layout, ownership badges, lien icons, turn timer, player avatar initials, event deck backs, modal styles, loading states, accessibility focus, connection indicators. Use Lucide/Kenney if desired; track licenses. No copyrighted character, logo, board scan, card scan, music or commercial token replica is included.

Accessibility: keyboard actions and focus management, textual tile navigation, accessible turn/event notices, reduced motion option, consistent contrast, unique shapes in addition to colors, visible focus, readable numbers.
