import { afterEach, expect, test, vi } from "vitest";
import { startGame } from "../application/genesis";
import { replay } from "../application/replay";
import {
	content,
	type GameAction,
	type LobbySetup,
	type TableEvent,
} from "../application/table";
import { gameRules } from "../domain/game";
import { MemoryGameStore } from "../storage/memory";
import { LocalTable } from "./local-table";
import { createGameOutcomeSource } from "./turn-outcomes";

const a = "ada";
const b = "bram";
const c = "cass";

async function createTable(seats: readonly string[], rolls: number[]) {
	const store = new MemoryGameStore<GameAction, TableEvent>();
	const table = await LocalTable.open(
		{
			room: "room",
			settings: { playerCap: 6, purchaseSeconds: 90, roundLimit: 1 },
			gameplayHost: a,
			committedAtUtcMs: Date.now(),
			seats: seats.map((id, index) => ({
				id,
				name: id,
				marker: `token-${index + 1}`,
				ready: true,
			})),
		},
		{
			store,
			start: (setup: LobbySetup) =>
				startGame(setup, {
					turnOrder: seats,
					deckOrder: {
						city: content.events
							.filter(({ deck }) => deck === "city")
							.map(({ id }) => id),
						market: content.events
							.filter(({ deck }) => deck === "market")
							.map(({ id }) => id),
					},
				}),
			outcomes: createGameOutcomeSource(() => {
				const roll = rolls.shift();
				if (!roll) throw new Error("The fixture ran out of rolls");
				return roll - 1;
			}),
		},
	);
	return { table, store };
}

async function commit(table: LocalTable, actor: string, action: GameAction) {
	const result = await table.submit(actor, action);
	expect(result).toHaveProperty("events");
}

afterEach(() => vi.useRealTimers());

test("subscribers see committed timeouts and reopening preserves a paused deadline across host replacement", async () => {
	vi.useFakeTimers({
		toFake: ["setTimeout", "clearTimeout", "performance", "Date"],
	});
	const { table, store } = await createTable([a, b, c], [1]);
	const change = vi.fn();
	const unsubscribe = table.subscribe(change);
	await commit(table, a, { kind: "roll" });
	expect(table.timerRemainingMs()).toBe(90_000);
	await vi.advanceTimersByTimeAsync(25_000);
	await table.loseHost();
	expect(table.timerRemainingMs()).toBe(65_000);
	expect(
		await table.submit(a, {
			kind: "buyPermit",
			generation: table.view(a).timerGeneration,
		}),
	).toMatchObject({ kind: "rejected" });
	await table.volunteer(c);
	await table.volunteer(b);
	await vi.advanceTimersByTimeAsync(119_999);
	expect(table.getSnapshot().host).toBe(a);
	expect(table.timerRemainingMs()).toBe(65_000);
	// The deadline starts handoff synchronously. Real Web Crypto used during
	// genesis replay resolves independently of the virtual timer queue.
	const resumed = new Promise<void>((resolve) => {
		const stop = table.subscribe(() => {
			if (table.getSnapshot().changingHost) return;
			stop();
			resolve();
		});
	});
	vi.advanceTimersByTime(1);
	expect(table.getSnapshot().changingHost).toBe(true);
	await resumed;
	expect(table.getSnapshot().host).toBe(c);
	expect(table.timerRemainingMs()).toBe(65_000);
	await vi.advanceTimersByTimeAsync(65_000);
	expect(table.view(b).phase).toBe("auction");
	expect(table.getSnapshot().entries.at(-1)?.events).toEqual([
		{ kind: "auctionOpened", permit: "P01", reason: "expired" },
	]);
	expect((await store.load("room"))?.entries.at(-1)?.term).toBe(2);
	expect(change).toHaveBeenCalled();
	unsubscribe();
	await table.close();
});

test("a returning host preserves the original clock when two seats cannot form a majority", async () => {
	vi.useFakeTimers({
		toFake: ["setTimeout", "clearTimeout", "performance", "Date"],
	});
	const { table } = await createTable([a, b], [1]);
	await commit(table, a, { kind: "roll" });
	await vi.advanceTimersByTimeAsync(20_000);
	await table.loseHost();
	await table.volunteer(b);
	await vi.advanceTimersByTimeAsync(120_000);
	expect(table.getSnapshot().pause?.volunteers).toEqual([]);
	expect(table.getSnapshot().host).toBe(a);
	expect(table.timerRemainingMs()).toBe(70_000);
	table.waitForHost();
	await table.restoreHost();
	expect(table.getSnapshot().pause).toBeNull();
	expect(table.timerRemainingMs()).toBe(70_000);
	await table.close();
});

test("replays a concluded local match to the identical final ranking", async () => {
	const { table, store } = await createTable([a, b], [1, 3]);
	for (const actor of [a, b]) {
		await commit(table, actor, { kind: "roll" });
		await commit(table, actor, {
			kind: "buyPermit",
			generation: table.view(actor).timerGeneration,
		});
		await commit(table, actor, { kind: "endTurn" });
	}
	const log = await store.load("room");
	if (!log) throw new Error("Expected a committed match");
	const final = await replay(log, gameRules);
	expect(final.game.result).toEqual(table.view(a).result);
	expect(final.game.result?.rankings.map(({ netWorth }) => netWorth)).toEqual([
		1010, 1002,
	]);
	expect(table.redactedLog()).not.toHaveProperty("deckOrder");
	expect(table.redactedLog().entries).toHaveLength(6);
	await table.close();
});
