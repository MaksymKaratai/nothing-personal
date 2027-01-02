# Nothing Personal

**Buy the city. Bankrupt your friends.**

Play Metro Market with two to six people sharing a desktop or tablet. Buy permits, develop districts, negotiate and compete for the highest net worth after 18 rounds. Choose a different limit or play until only one player remains.

## Run locally

Use Node 26.15.1, pnpm 12.31.0 and Python 3. From the repository root run

```sh
pnpm run verify:deps
pnpm run verify:design
pnpm dev
```

Open the printed local URL under `/nothing-personal/`. Choose **Create game**, enter unique names and markers, set the round limit and purchase clock, then mark each player ready. For a quick trial, choose one round. Changing the settings clears readiness.

Use **Play as** to pass control for a bid or trade response. Use **Tile list** to inspect every space without artwork. Purchase decisions default to 60 seconds. Each valid bid restarts a 20-second auction. Passing still lets you bid later.

This build keeps the local game in memory. Refreshing or leaving the page can end the game. The final match log contains player names and public actions. Keep it private. It cannot resume a game. Online rooms remain unavailable pending the [connectivity trials](docs/connectivity.md), recovery and host migration gates.

## Verify a change

After dependency and design verification, run

```sh
pnpm run lint
pnpm run typecheck
pnpm test
pnpm run test:integration
pnpm run build
pnpm exec playwright install chromium webkit
pnpm run test:e2e
```

Browser checks exercise the production build under its Pages prefix. Separate development fixtures supply deterministic scenarios and local WebRTC signaling. See the [rules and regression map](docs/decisions.md) and [implementation record](docs/implementation/PROGRESS.md).

See the [local trial](docs/local-trial.md) for keyboard replay and prompt observations.
