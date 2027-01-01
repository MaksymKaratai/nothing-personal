# Browser feasibility of the proposed Raft core

Keep a replaceable ordering port. Proceed to Unit 10 with the proposed etcd RawNode worker, subject to the production checks below. A change of Raft leader cannot shorten the gameplay pause.

The isolated experiment used checksum-verified Go 1.27.5 with matching wasm_exec.js, go.etcd.io/raft/v3 v3.7.0 and google.golang.org/protobuf v1.36.11. Native and js/wasm tests and vet passed. The stripped worker binary measured 10,279,105 bytes, around 2.33 MiB gzipped. Load it only for replicated play.

Four isolated Playwright contexts each ran one worker with IndexedDB. Chromium 161 and WebKit 27.2 passed using a simulated queue. A 2–2 partition blocked the proposal until healing. Closing the leader before replication allowed the proposal to disappear. With three durable copies and lost acknowledgments, all four converged after restart with the proposal applied once. An aborted transaction prevented outbound responses. An absent record blocked restart.

The fixture used strings, a full disk image and a fixed genesis snapshot. Unit 10 must reproduce this with authenticated PeerJS, real game receipts, immutable voters, retention fencing, atomic suffix changes, exact 64-bit protocol values, checkpointed clocks and a current-term barrier. Test independent networks and physical tablets separately. Block promotion on any failed safety check. No alternate election scheme is approved.
