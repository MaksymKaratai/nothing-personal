import { describe, expect, it, vi } from "vitest";
import { type LobbySetup, startGame } from "../application/genesis";
import { replay } from "../application/replay";
import type { SavedGame } from "../application/store";
import { canonical, content, defaultSettings } from "../content";
import type { Outcome } from "../domain/rules";
import { initialState } from "../domain/state";
import {
	createTurnRules,
	type TurnAction,
	type TurnEvent,
	turnRules,
} from "../domain/turn";
import { MemoryGameStore } from "../storage/memory";
import { ScriptedOutcomes } from "./scripted-outcomes";
import { GameSession } from "./session";
import {
	createShuffledGenesis,
	createTurnOutcomeSource,
} from "./turn-outcomes";

const setup: LobbySetup = {
	room: "turn-replay",
	settings: { ...defaultSettings, purchaseSeconds: 90 },
	gameplayHost: "a",
	committedAtUtcMs: 1000,
	seats: [
		{ id: "a", name: "Anya", marker: "triangle", ready: true },
		{ id: "b", name: "Basil", marker: "circle", ready: true },
	],
};
const cards = {
	city: content.events
		.filter(({ deck }) => deck === "city")
		.map(({ id }) => id),
	market: content.events
		.filter(({ deck }) => deck === "market")
		.map(({ id }) => id),
};

describe("replaying committed turns", () => {
	it("replays a full round and a chained service purchase from a JSON save", async () => {
		const genesis = await startGame(setup, {
			turnOrder: ["a", "b"],
			deckOrder: {
				city: ["CITY-05", ...cards.city.filter((id) => id !== "CITY-05")],
				market: [
					"MARKET-06",
					...cards.market.filter((id) => id !== "MARKET-06"),
				],
			},
		});
		const store = new MemoryGameStore<TurnAction, TurnEvent>();
		await store.create(genesis);
		const frames = [
			{ actor: "a", kind: "roll", outcomes: [{ kind: "d20", value: 2 }] },
			{ actor: "a", kind: "endTurn", outcomes: [] },
			{ actor: "b", kind: "roll", outcomes: [{ kind: "d20", value: 20 }] },
			{ actor: "b", kind: "endTurn", outcomes: [] },
			{ actor: "a", kind: "roll", outcomes: [{ kind: "d20", value: 8 }] },
		] satisfies {
			actor: string;
			kind: TurnAction["kind"];
			outcomes: Outcome[];
		}[];
		const script = new ScriptedOutcomes<TurnAction>(
			frames.map(({ actor, outcomes }, index) => ({
				intent: { room: genesis.room, actor, id: `turn-${index}` },
				outcomes,
			})),
		);
		const supply = vi.fn(script.supply.bind(script));
		const clock = vi.fn(() => 2000);
		const options = {
			store,
			rules: turnRules,
			clock: { nowUtcMs: clock },
			outcomes: { supply },
			term: 1,
			hostEpoch: 0,
			authenticate: (actor: string) => ({ room: genesis.room, actor }),
		};
		const session = await GameSession.open(genesis.room, options);
		const entries = [];
		for (const [index, { actor, kind, outcomes }] of frames.entries()) {
			const frame = {
				protocolVersion: genesis.compatibility.protocol,
				hostEpoch: 0,
				payload: {
					room: genesis.room,
					actor,
					id: `turn-${index}`,
					expectedRevision: index,
					action: { kind },
				},
			};
			const reply = await session.receive(actor, frame);
			if (!("events" in reply)) throw new Error(reply.reason);
			expect(reply.outcomes).toEqual(outcomes);
			expect(reply.index).toBe(index + 1);
			expect(await session.receive(actor, frame)).toEqual(reply);
			entries.push(reply);
			if (index === 3) {
				expect(session.projection("a")).toMatchObject({
					round: 2,
					activeSeat: "a",
					phase: "initialManagement",
					roll: null,
				});
			}
		}
		expect(entries[0]?.events).toContainEqual(
			expect.objectContaining({
				kind: "moved",
				from: 2,
				path: [1, 0],
				destination: 0,
				hubCrossings: 0,
			}),
		);
		expect(entries[4]?.events).toContainEqual(
			expect.objectContaining({
				kind: "moved",
				from: 8,
				path: [9, 10, 11, 12],
				destination: 12,
			}),
		);
		expect(supply).toHaveBeenCalledTimes(frames.length);
		expect(clock).toHaveBeenCalledTimes(frames.length);

		const saved = await store.load(genesis.room);
		if (!saved) throw new Error("Expected the turn log");
		const json: SavedGame<TurnAction, TurnEvent> = JSON.parse(
			JSON.stringify(saved),
		);
		const reloaded = await replay(json, turnRules);
		expect(canonical(reloaded)).toBe(canonical(await replay(saved, turnRules)));
		expect(reloaded.game).toMatchObject({
			round: 2,
			roll: 8,
			activeSeat: "a",
			phase: "purchase",
			pendingPermit: {
				kind: "purchase",
				seat: "a",
				permit: "P12",
				tile: 12,
				roll: 8,
			},
			players: [
				{ position: 12, cash: 1050 },
				{ position: 20, cash: 1050 },
			],
			decks: {
				city: { discard: ["CITY-05"] },
				market: { discard: ["MARKET-06"] },
			},
		});
		const restore = new MemoryGameStore<TurnAction, TurnEvent>();
		await restore.create(json.genesis);
		for (const entry of json.entries)
			await restore.append(genesis.room, entry.index - 1, entry);
		const reopened = await GameSession.open(genesis.room, {
			...options,
			store: restore,
		});
		expect(reopened.projection("a")).toEqual(session.projection("a"));
		expect(reopened.projection("a")).not.toHaveProperty("decks");
		expect(supply).toHaveBeenCalledTimes(frames.length);
		expect(clock).toHaveBeenCalledTimes(frames.length);
	});

	it("supplies reshuffles just in time for both decks in the same chained movement", async () => {
		const genesis = await startGame(setup, {
			turnOrder: ["a", "b"],
			deckOrder: cards,
		});
		const state = {
			...initialState(genesis),
			decks: {
				city: { draw: [], discard: cards.city, inFlight: null },
				market: { draw: [], discard: cards.market, inFlight: null },
			},
		};
		const rules = createTurnRules({
			...content,
			events: content.events.map((card) => {
				if (card.id === "CITY-01")
					return { ...card, effect: { op: "move_relative", steps: 6 } };
				if (card.id === "MARKET-01")
					return { ...card, effect: { op: "move_relative", steps: -6 } };
				return card;
			}),
		});
		const inOrder = [9, 8, 7, 6, 5, 4, 3, 2, 1];
		const bytes = [1, ...inOrder, ...inOrder];
		const readByte = vi.fn(() => {
			const byte = bytes.shift();
			if (byte === undefined) throw new Error("Unexpected randomness request");
			return byte;
		});
		const source = createTurnOutcomeSource(readByte, rules);
		const intent = {
			room: genesis.room,
			actor: "a",
			id: "chained",
			expectedRevision: 0,
			action: { kind: "roll" },
		} as const;
		expect(await source.supply(state, { ...intent, actor: "b" })).toEqual([]);
		expect(readByte).not.toHaveBeenCalled();

		const outcomes = await source.supply(state, intent);
		expect(outcomes).toEqual([
			{ kind: "d20", value: 2 },
			{ kind: "deckShuffle", deck: "city", order: cards.city },
			{ kind: "deckShuffle", deck: "market", order: cards.market },
		]);
		expect(readByte).toHaveBeenCalledTimes(19);
		const result = rules.decide(state, intent, outcomes);
		if (result.kind !== "accepted") throw new Error(result.reason);
		const final = result.events.reduce(rules.apply, state);
		expect(final).toMatchObject({
			phase: "finalManagement",
			roll: 2,
			visitedEvents: [2, 8],
			decks: {
				city: {
					draw: cards.city.slice(1),
					discard: ["CITY-01"],
					inFlight: null,
				},
				market: {
					draw: cards.market.slice(1),
					discard: ["MARKET-01"],
					inFlight: null,
				},
			},
		});
	});
});

describe("coordinator setup", () => {
	it("shuffles the ready seats and each deck separately before freezing genesis", async () => {
		const inOrder = [9, 8, 7, 6, 5, 4, 3, 2, 1];
		const bytes = [0, ...inOrder, ...Array<number>(9).fill(0)];
		const readByte = vi.fn(() => {
			const byte = bytes.shift();
			if (byte === undefined) throw new Error("Unexpected randomness request");
			return byte;
		});
		const genesis = await createShuffledGenesis(setup, readByte);
		expect(genesis.turnOrder).toEqual(["b", "a"]);
		expect(genesis.deckOrder).toEqual({
			city: cards.city,
			market: [...cards.market.slice(1), "MARKET-01"],
		});
		expect(genesis.seats).toEqual(
			setup.seats.map(({ ready: _ready, ...seat }) => seat),
		);
		expect(Object.isFrozen(genesis.settings)).toBe(true);
		expect(Object.isFrozen(genesis.turnOrder)).toBe(true);
		expect(Object.isFrozen(genesis.deckOrder.city)).toBe(true);
		expect(Object.isFrozen(genesis.deckOrder.market)).toBe(true);
		expect(readByte).toHaveBeenCalledTimes(19);
	});
});
