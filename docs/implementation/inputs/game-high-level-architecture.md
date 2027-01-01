# High-Level Architecture — Peer-to-Peer Property Trading Game

**Status:** Proposed architecture, v0.1
**Scope:** A private, browser-based multiplayer board game for friends
**Date:** 31 December 2026

## 1. Executive summary

Build an original property-trading strategy game that runs entirely in players' browsers. It will be distributed as a static web application via GitHub Pages, with no dedicated game server or centralized game database.

Players create or join private sessions through invitation links. Browsers establish WebRTC peer-to-peer connections and maintain replicated copies of the game state. One participating browser acts as the session coordinator at a time, but the original creator is not permanently privileged. If the coordinator disconnects, the remaining peers can elect a replacement, provided they can form a quorum.

A small, replaceable external connection-discovery service may be used to establish peer connections. STUN and, when necessary, TURN infrastructure will assist connectivity across home networks and firewalls. These services do not own the game state or execute game rules.

## 2. Goals and scope

### Goals

- A familiar, social, turn-based property-trading experience with original rules expression, branding, board, artwork and game content.
- Browser access through a shared link; no mandatory application installation or account.
- Private games initially designed for 2–6 players.
- Automatic game-state synchronization, reconnection and coordinator migration.
- Local persistence and the ability to resume unfinished games.
- No dedicated application backend, central database, advertisements or public matchmaking.
- A modular implementation that can be developed, tested and distributed from one Git repository.

### Non-goals for the initial release

- A reproduction of any existing commercial board game or its distinctive assets.
- Ranked or competitive online matchmaking, anonymous strangers, payments or centralized user profiles.
- Byzantine fault tolerance or strong guarantees against intentionally modified clients.
- Guaranteed connectivity through every firewall without a relay.
- Continuing the same authoritative game history through arbitrary network partitions.

**Assumption:** players are friends who are broadly trusted. Accidental failures and network interruptions are the primary fault model.

## 3. System context

```mermaid
flowchart TB
    GH["GitHub Pages<br/>Static application and assets"]
    SIG["Signaling service<br/>Discovery and connection handshake"]
    ICE["STUN / optional TURN<br/>Connectivity assistance"]

    subgraph Session["Private multiplayer session"]
        A["Player A's browser<br/>Game runtime + local state"]
        B["Player B's browser<br/>Game runtime + local state"]
        C["Player C's browser<br/>Game runtime + local state"]
        D["Player D's browser<br/>Game runtime + local state"]
        A <--> B
        A <--> C
        A <--> D
        B <--> C
        B <--> D
        C <--> D
    end

    GH -.-> A
    GH -.-> B
    GH -.-> C
    GH -.-> D
    SIG -.- Session
    ICE -.- Session
```

All clients download the same application. Each client runs the entire game engine, networking layer and persistence layer. WebRTC Data Channels carry game messages between peers, directly when possible or through a TURN relay when required.

The signaling and connectivity components are logically separate from the game runtime. Their failure may impede new connections or reconnection, but does not inherently stop a game whose required peer connections remain operational.

### Infrastructure boundaries

| Component | Responsibility | Stores authoritative game state? |
|---|---|---|
| GitHub Pages | Hosting HTML, JavaScript, CSS, game definitions and original assets | No |
| Signaling service | Temporary room discovery, connection negotiation and peer rediscovery | No |
| STUN | Network address discovery for establishing connections | No |
| TURN (fallback) | Relaying network traffic when direct connectivity is unavailable | No |
| Player browsers | Rules execution, game state replication, coordination and local saves | Yes, collectively |

A signaling service/provider must still be selected and evaluated for availability, privacy, limits and operating cost. GitHub Pages cannot itself run a dynamic signaling backend. A manual offer/answer exchange via a messenger is a possible fallback, not the default user experience.

**Constraint:** zero dedicated game infrastructure is achievable; zero external network dependencies cannot be guaranteed while retaining convenient, reliable worldwide browser connections.

## 4. Logical architecture

```mermaid
flowchart TD
    UI["Presentation<br/>Board, turns, trades, lobby, connection status"]
    SESSION["Session management<br/>Membership, invitations, reconnect"]
    CMD["Application layer<br/>Command validation and orchestration"]
    RULES["Game engine<br/>Deterministic rules and state transitions"]
    CONS["Replication and coordination<br/>Ordered log, elections, commitment"]
    TRANS["Transport abstraction<br/>WebRTC Data Channels"]
    DISC["Discovery adapter<br/>Signaling and ICE"]
    STORE["Local persistence<br/>IndexedDB"]
    STATE["Read model<br/>Current committed state"]

    UI --> CMD
    UI --> SESSION
    SESSION --> DISC
    SESSION --> CONS
    CMD --> RULES
    CMD --> CONS
    CONS <--> TRANS
    CONS --> RULES
    CONS --> STORE
    RULES --> STATE
    STATE --> UI
    STORE --> STATE
```

| Module | Responsibility |
|---|---|
| Presentation | Renders the board and available actions; makes connection and recovery status visible. Never mutates authoritative game state directly. |
| Game engine | Pure domain logic: players, properties, movement, transactions, auctions, turns, victory conditions and configurable rules. Independent of UI and networking. |
| Application layer | Converts user intentions into typed commands, checks permissions and coordinates execution. |
| Session manager | Private invitations, lobby, membership, peer identity, lifecycle and reconnection. |
| Coordination and replication | Selects a coordinator, orders changes, replicates the log and commits entries under a consensus protocol. |
| Transport | Reliable ordered peer messaging, channel lifecycle, retries and connectivity monitoring. |
| Persistence | Stores committed events, snapshots and required consensus metadata locally; supports recovery and save export/import. |

The game engine is reusable in single-device and multiplayer modes. Transport, storage and discovery are behind interfaces so providers can change without changing game rules.

## 5. Multiplayer topology and session lifecycle

### Topology

Use a full mesh of WebRTC Data Channels for small rooms. A six-player game requires 15 pairwise connections. A logical coordinator orders game actions, while the physical connections remain peer-to-peer. This avoids making the original creator a permanent network hub.

### Create and join

1. Player A opens the GitHub Pages application, creates a private lobby and chooses original game settings.
2. The application creates a session identifier, invitation credential and local player identity.
3. A shares the invitation link privately. Each participant discovers available peers through signaling and establishes authenticated WebRTC connections.
4. The lobby displays participant and connectivity status. When everyone is ready, the coordinator freezes the initial voting membership and commits the initial game definition.
5. Every participant executes the same game and saves its own local replica.

Players joining after the start are initially limited to reconnecting existing identities. New participants, spectators or changes to voting membership are deferred until safe membership-change behavior is designed.

### Reconnect and resume

A returning player may reconnect through any available participant, not only the creator. Its browser authenticates the player, compares committed log position and state digest, then retrieves missing entries or a compatible snapshot and log suffix. It discards conflicting, uncommitted entries as required by the replication protocol.

If every player leaves, local saves remain available subject to browser storage retention. To resume the **same** session safely, enough compatible voting members must return. If only an exported save survives and a quorum cannot be reconstructed, users may explicitly start a new recovery session from that save, with a new session ID and membership. Silent history forks are not allowed.

## 6. Game state and consistency

### Deterministic replicated state machine

Each browser derives game state from an agreed initial configuration and an ordered sequence of committed changes.

The initial definition includes a unique session ID, ruleset version, board definition, player roster and starting state. Subsequent changes represent domain events such as completed movement, a property purchase, a trade settlement or a turn transition.

The authoritative source is the **committed replicated log**, not an individual player's UI state or an unverified snapshot.

### Command processing

```mermaid
sequenceDiagram
    participant P as Active player
    participant C as Elected coordinator
    participant R as Voting replicas
    P->>C: Submit command + unique command ID
    C->>C: Validate against committed game state
    C->>R: Propose ordered log entry
    R->>R: Validate and persist entry
    R-->>C: Replication acknowledgements
    Note over C,R: Commit according to consensus rules
    C-->>R: Communicate committed position
    C-->>P: Action accepted and committed
    Note over P,R: Apply committed changes and refresh UI
```

Commands carry unique identifiers to make retries idempotent. The engine validates the actor, legal turn, resource balances, ownership and other relevant rules. A single trade or related multi-step transaction should be committed atomically where required.

All replicas apply committed changes in sequence, using integer currency values and explicit outcomes for random events. Local clocks and independent random-number generators must not introduce differences into the reducer. Random outcomes are generated by the coordinator and committed as data in the initial trusted-player model. Distributed verifiable randomness is a possible later enhancement.

Periodically capture snapshots associated with a specific committed log position, consensus term and ruleset version. Deterministic state fingerprints help detect corruption or software-version mismatches. Persistence must distinguish uncommitted entries from committed ones.

## 7. Coordinator migration and fault tolerance

### Consistency strategy

Use a fixed-membership, crash-fault-tolerant consensus protocol for resilient multiplayer. Raft is the recommended reference model for leader election, durable log replication and safety. Select or validate a suitable implementation before committing to a library. A heartbeat plus arbitrary election rule alone is not sufficient.

The coordinator owns ordering responsibility only during its current term; it does not own the game. A replacement coordinator may be elected from eligible peers according to the protocol's log freshness, voting and term rules. The coordinator acknowledges a game action as final only after the protocol commits it.

Consensus metadata and log entries required for safety must be persisted before the corresponding durable acknowledgements or votes.

### Quorum and availability

A majority of the fixed voting membership must be able to communicate to commit new changes.

| Voting players | Required majority | Failures tolerated while making progress |
|---:|---:|---:|
| 2 | 2 | 0 |
| 3 | 2 | 1 |
| 4 | 3 | 1 |
| 5 | 3 | 2 |
| 6 | 4 | 2 |

Example: A, B, C and D are playing. A loses connectivity. B, C and D can elect a new coordinator, preserve committed actions and continue. A later rejoins as a replica and catches up. If the network instead splits into two groups of two, both sides pause rather than creating incompatible authoritative histories.

| Failure scenario | Expected behavior |
|---|---|
| Ordinary participant disconnects | Mark offline, continue if quorum and gameplay policy permit. |
| Coordinator disconnects | Pause briefly; elect a replacement with quorum and resume. |
| Disconnection during an action | A committed action survives; an uncommitted action may be retried or discarded. |
| No quorum | Freeze authoritative game mutations until quorum returns. |
| Disconnected player's turn | Apply a deterministic, preselected pause/timeout policy. Initial default: pause for the player. |
| Signaling provider unavailable | Existing stable connections may continue; new connections or recovery may fail. |
| Browser closes or device restarts | Reopen and recover persisted identity, log and state, then resynchronize. |
| Browser storage is cleared | Recover from other peers or an exported save if available. Identity may also require explicit reauthorization. |

An eliminated player is not automatically removed from the voting membership. Player elimination and voting-member changes must be treated separately to avoid unsafe quorum changes. Advanced membership reconfiguration is deferred.

## 8. Deployment and operation

- **Source repository:** one repository containing the application, game definitions, architecture documentation and tests.
- **CI:** run domain, protocol and multiplayer tests before deployment.
- **CD:** build the versioned static application and publish to GitHub Pages through GitHub Actions.
- **Configuration:** public settings identify the signaling and ICE providers. Never embed secret API keys or long-lived privileged TURN credentials in a static bundle. If secure TURN credentials require a separate issuance service, use a suitable managed provider or accept a reduced connectivity scope.
- **Compatibility:** peers verify protocol, ruleset and save-schema compatibility before joining. An active game stays on its original ruleset; incompatible clients cannot silently participate.
- **Persistence:** IndexedDB contains local saves and required protocol state. Request persistent browser storage where supported and provide explicit export/import because retention is not guaranteed.
- **Availability:** the application requires the browser to remain operational to participate. Background throttling, sleeping devices and unstable mobile networks are treated as normal disconnects.

No server-side game process, central database, account service or operational cluster is required.

## 9. Security and trust

- Private sessions use an unguessable invitation credential, authenticated peer membership and persistent player identities. Treat invitation links as secrets; keep credentials out of telemetry and avoid unnecessary exposure to signaling infrastructure.
- WebRTC encrypts data in transit. Application-level membership authentication is still necessary; encrypted transport alone does not prove a peer is entitled to join.
- Validate incoming messages, sender membership, command legality, sequence/term and payload size. Apply limits to prevent accidental flooding or abuse.
- Only compatible application versions may participate.
- Direct peer connections may disclose network addresses to other participants and external services; this is a private-friends architecture, not an anonymity system.
- Assume honest consensus participants. A malicious client may inspect locally replicated information, falsify its behavior or bias randomness. Anti-cheat and genuinely secret game information would require additional protocols beyond the initial scope.
- Use only original game assets and branding, and maintain licenses for third-party dependencies. No legal clearance is implied by this design.

## 10. Technology choices

| Layer | Proposed choice |
|---|---|
| Frontend | React + TypeScript |
| Build / packaging | Vite and static browser deployment |
| Board rendering | CSS/SVG or Canvas; choose based on prototype |
| Game engine | Pure TypeScript domain modules |
| Peer transport | Browser WebRTC Data Channels |
| Discovery / NAT traversal | Replaceable signaling adapter, STUN and optional TURN |
| Coordination | Validated Raft-style replicated-log implementation for resilient release |
| Browser storage | IndexedDB through a persistence adapter |
| Testing | Vitest, Playwright, deterministic protocol simulation |
| CI/CD and hosting | GitHub Actions and GitHub Pages |

These are initial recommendations rather than mandatory dependencies. In particular, networking and consensus libraries are not selected yet.

## 11. Delivery roadmap and acceptance criteria

| Stage | Scope | Exit criteria |
|---|---|---|
| A — Game domain | Original rules, board, local play | Complete a game locally; replay produces identical state. |
| B — Multiplayer vertical slice | GitHub Pages, invitation links, connectivity, one coordinator | Players on separate home/mobile networks can join and complete a turn. This prototype may pause if the coordinator leaves. |
| C — Replication and persistence | Replicated state, commands, log, snapshots, local saves | Reconnect restores state; duplicate commands do not duplicate effects. |
| D — Resilient multiplayer | Consensus, election, failover and recovery | Four-player session survives creator disconnection; returning creator catches up; a 2–2 partition cannot commit divergent histories. |
| E — Playability | Accessibility, responsive UI, original assets, session diagnostics and polished gameplay | Friends can start, play, save and resume a session without developer intervention, within supported networking conditions. |

Test the fault model explicitly: lost messages or connections, late and duplicated commands, simultaneous elections, coordinator failure around commitment, complete room restart, stale replicas, version mismatch and NAT/relay failures. Use deterministic simulations for consensus behavior and real multi-browser tests across representative networks for connectivity.

## 12. Key decisions and open questions

| Item | Position |
|---|---|
| Static distribution | **Accepted:** GitHub Pages. |
| Central game backend and database | **Excluded.** |
| Session topology | **Proposed:** full peer mesh for 2–6 players. |
| Consistency | **Proposed:** prioritize one correct history over availability during partitions. |
| Storage | **Proposed:** durable local log/snapshots and portable save exports. |
| Signaling and TURN provider | **Open:** validate candidate services, costs, limits, privacy and cross-network success before final selection. |
| Consensus implementation | **Open:** evaluate existing implementations or a rigorously tested protocol; do not substitute unsafe ad hoc failover. |
| Disconnect/turn behavior | **Open:** pause by default; choose configurable timeout/skip policies later. |
| Two-player resilience | **Known trade-off:** loss of either voter pauses a fixed two-member session. |
| Original visual design and game rules | **Open:** separate product and game-design specification. |

## References

- [GitHub Docs — What is GitHub Pages?](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
- [WebRTC — Getting started with peer connections](https://webrtc.org/getting-started/peer-connections)
- [MDN — Introduction to WebRTC protocols](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols)
- [MDN — Using WebRTC data channels](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels)
- [Raft consensus algorithm](https://raft.github.io/)
- [Ongaro and Ousterhout — In Search of an Understandable Consensus Algorithm](https://raft.github.io/raft.pdf)

---

This document defines the system boundaries and proposed architecture, not the implementation-level protocol or a finished game. The first technical design activity should be a WebRTC connectivity proof of concept and a deterministic offline game-engine prototype; consensus and recovery then receive their own detailed design.
