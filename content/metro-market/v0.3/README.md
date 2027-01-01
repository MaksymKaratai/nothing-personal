# Nothing Personal — private online board game
**Game design specification • v0.3 • 1 January 2027**

A self-contained starting point for a private property-trading game for 2–6 friends. Players acquire businesses, negotiate trades, invest in districts and collect revenue. The design intentionally uses its own board, economy, event cards, graphics, and terminology rather than reproducing a commercial game's specific content.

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

## 1. What is included

| File | Purpose |
|---|---|
| README.md | Complete gameplay rules, visual and player-facing requirements |
| data/config.json | Tunable numeric rules |
| data/board.json | Ordered 30-space track and space types |
| data/districts.json | Six districts, membership, colors |
| data/permits.json | 22 purchasable assets and price/rent schedules |
| data/events.json | 20 original cards, card text and structured gameplay effects |
| art/board.svg | Fully labeled circular board, editable vector reference |
| art/permits/ | 22 individual asset-card designs |
| art/events/ | 20 individual event-card designs |
| art/tokens/ | Six distinct geometric player markers |
| art/die-1.svg … die-20.svg | Twenty d20 result graphics |
| art/upgrade-1.svg … upgrade-3.svg | Three development-stage icons |

The board combines a generated city illustration with vector labels and original vector artwork for this project, not photographs of proprietary game components. The graphics are prototype-quality, ready for UI integration, not finalized production art. The JSON is authoritative for game logic; card text and images are presentation. Technical architecture, implementation and technology choices are intentionally outside this specification and belong to a separate agent.

## 2. Reference resources

The following public pages are useful when researching familiar property-trading concepts and visual asset licensing. They are external links, not packaged copies of commercial rules or components.

* Hasbro, official classic product/instructions: https://instructions.hasbro.com/en-gb/instruction/monopoly-game — manufacturer's download link, official edition and components.
* Hasbro, newer classic product/instructions: https://instructions.hasbro.com/en-us/instruction/monopoly-board-game-classic-game-with-storage-tray-and-larger-tokens-family-games-8 — newer edition; do not assume editions have identical rules.
* U.S. Copyright Office, games: https://www.copyright.gov/register/tx-games.html — distinguishes methods of play from protectable literary and pictorial expression. This is a U.S. guidance resource, not a Ukraine-specific legal determination or permission to copy a commercial game.
* Kenney, Board Game Icons: https://kenney-assets.itch.io/board-game-icons — CC0 icons for cards, dice, actions and resources. Optional additional asset source; not downloaded or bundled.
* Lucide, icon collection: https://lucide.dev/ and https://lucide.dev/license — ISC license; keep the required copyright and permission notices if incorporated. Not bundled.

Accessed 1 January 2027. Use the commercial rules via their official source for personal reference; build from this project's own requirements and assets. Private use is not a blanket intellectual-property exemption. The working title has not been trademark-cleared.

## 3. Game scope and design targets

* 2–6 human players, private invite-only rooms, complete match on browser desktop or tablet.
* 18 complete rounds by default (configurable before start); earlier victory if only one solvent player remains. Aim for 60–120 minutes, subject to playtesting.
* One circuit of 30 spaces; clockwise movement. Six districts contain 2 or 3 businesses each; one player may own several businesses.
* Three transit operations, two public services, two decks (10 cards each), civic office, municipal dues, public plaza and Central Hub.
* Credits are integer virtual currency, not real money. No ads, purchases, accounts, AI opponents or public matchmaking in MVP.
* Original differentiators: finite rounds and net-worth scoring, circular city map, permit-based financing, three expansion levels, district bonuses, civic inspection without incarceration, different locations/economy/events and a single d20.
* Core game should stay usable even with artwork disabled; every action is accessible using text.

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

## 6. Private multiplayer — player-facing behavior

* Play only with invited friends. A private invitation allows participants to join the lobby.
* Pause gameplay clocks for 120 seconds after host loss. Players can volunteer. Restore a returning host before expiry, otherwise assign the first eligible volunteer or next eligible seat by turn order with quorum.
* A player who disconnects should be able to return with their original identity, marker, holdings, and cash.
* The active-player disconnect grace period is 180 seconds. Then offer wait or save and leave. Do not silently bankrupt a disconnected player outside the debt-resolution rules.
* Auction timers continue only while the host remains connected and the match is running.
* Players should see the current player, round, game actions, balances and holdings. Unrevealed cards remain hidden.

## 7. Gameplay acceptance scenarios

| Scenario | Expected outcome |
|---|---|
| New match with 4 players | 4 × 1,050 cash, 30 tiles, 22 available permits, two shuffled ten-card decks |
| From 27 roll 5 | Arrive on 2; receive Hub award once then draw City News |
| Natural 20 | Single movement and no repeat turn |
| Decline purchase | Auction opens; no bid leaves permit unowned |
| Competing bids | Only valid bids count; current high bidder and amount are visible |
| Rent with stage and complete district | Base schedule then floor × 1.25 |
| Pledge breaks district | Rent zero on pledged asset; others lose district bonus |
| Trade breaks district | Existing upgrades persist but future upgrade blocked |
| Debt covers via pledge | Pledge, settle exact obligation, resume turn |
| Bankruptcy | Cash transferred, assets reset, turn order skips eliminated |
| Chained card loops back to seen event | No duplicate draw; resolution ends |
| Deck exhausted | Shuffle discard; no missing or duplicated cards |
| Reconnect during auction | Correct bid, player identity, remaining time and available cash |
| Last round / last player | Finish and score according to the rules |
| 6 players on one tile | All markers distinguishable, list and keyboard remain usable |

Before locking balance, playtest with 2, 4 and 6 players. Evaluate the first bankruptcy round, cash distribution, purchase rate, match duration, upgrade payoff, event transfers, auction outcomes, district concentration and winners by seat. The proposed economic values have not yet been playtested.

## 8. Decisions pending

The city theme, 30-space layout, prices, rewards, round limit, player cap, and card effects are proposed defaults, not user-approved decisions. Confirm the visual style and game mechanics before development. No commercial assets are required for this original project.

Technical architecture, hosting, programming languages, APIs, state models, security implementation, testing infrastructure and delivery milestones are explicitly delegated to a separate technical agent.
