# Local table trial

Run the game using the [local setup](../README.md#run-locally). Choose two seats and one round. Use fictional names. Refreshing discards the in-memory game.

## Automated observations

The keyboard trial in `e2e/local.spec.ts` blocks images and plays a seeded match from the lobby to scoring. It checks the exported result and replays the same in-memory session. The event trial exercises a separate reveal. Playwright attaches elapsed milliseconds and completion for each measured prompt as `local-prompt-observations`. These durations include automation and browser waits. They cannot measure player comprehension.

To reproduce the observations locally after a build, run `pnpm run test:e2e --grep "plays and replays|announces an event" --reporter=html` and inspect each test's attachments. Keep reports outside version control.

One local run with reduced motion and two browser engines completed the following steps. All times are in milliseconds. The final row uses a separate seeded event.

| Automated step | Chromium | WebKit |
| --- | ---: | ---: |
| Open lobby | 828 | 516 |
| Set up seats and round limit | 2695 | 1480 |
| Start match | 661 | 338 |
| Seat 1: Roll | 765 | 769 |
| Seat 1: Purchase | 433 | 243 |
| Seat 1: End turn | 494 | 220 |
| Seat 2: Roll | 334 | 464 |
| Seat 2: Purchase | 294 | 122 |
| Seat 2: End turn | 183 | 195 |
| Export and verify final ranking | 185 | 237 |
| Return to lobby | 98 | 71 |
| Acknowledge revealed event | 303 | 127 |

## Human observation sheet

Start timing when the prompt is usable and stop at the player's decision. Record the device, input method, elapsed seconds, first misunderstood label and any help needed. Mark unseen prompts as unobserved. Repeat with images disabled, then try the map on a tablet.

| Prompt | What to observe |
| --- | --- |
| Lobby and readiness | Does the player notice readiness reset after a settings edit? |
| Roll and event | Can they explain the die result, changed balance and how to continue? |
| Purchase and auction | Can they find the deadline, select the responding seat and explain reserved cash? |
| Trade and counter | Can they identify the active negotiator and compare both portfolios? |
| Management and debt | Can they predict liquidation proceeds and cancel bankruptcy? |
| End turn, ranking and log | Can they identify the next player and explain the final ranking? |

Human results remain pending. The first desktop inspection found a clipped board and repeated headings. Both were corrected before the local browser trial.
