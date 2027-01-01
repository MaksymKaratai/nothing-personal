import { describe, expect, it } from "vitest";
import { content, defaultSettings, type Effect } from "../content";
import type { Intent, Outcome } from "./rules";
import {
	type DeckId,
	type GameState,
	initialState,
	type PermitState,
	type PlayerState,
} from "./state";
import { createTurnRules, type TurnAction, turnRules } from "./turn";

const seats = [
	{ id: "a", name: "Anya", marker: "triangle" },
	{ id: "b", name: "Basil", marker: "circle" },
	{ id: "c", name: "Cathy", marker: "square" },
	{ id: "d", name: "Dima", marker: "diamond" },
];
const deckOrder = {
	city: content.events
		.filter(({ deck }) => deck === "city")
		.map(({ id }) => id),
	market: content.events
		.filter(({ deck }) => deck === "market")
		.map(({ id }) => id),
};

function withCardFirst(deck: DeckId, card: string) {
	return [card, ...deckOrder[deck].filter((id) => id !== card)];
}

function game() {
	return initialState({
		room: "turn-tests",
		settings: defaultSettings,
		seats,
		turnOrder: seats.map(({ id }) => id),
		deckOrder,
	});
}

function setPlayer(
	state: GameState,
	id: string,
	changes: Partial<PlayerState>,
): GameState {
	return {
		...state,
		players: state.players.map((player) =>
			player.id === id ? { ...player, ...changes } : player,
		),
	};
}

function setPermits(
	state: GameState,
	changes: Record<string, Partial<PermitState>>,
): GameState {
	return {
		...state,
		permits: state.permits.map((permit) => ({
			...permit,
			...changes[permit.id],
		})),
	};
}

function intent(
	state: GameState,
	kind: TurnAction["kind"],
	actor = state.activeSeat,
): Intent<TurnAction> {
	return {
		room: state.room,
		actor,
		id: "test",
		expectedRevision: state.revision,
		action: { kind },
	};
}

function commit(
	state: GameState,
	kind: TurnAction["kind"],
	outcomes: readonly Outcome[] = [],
	rules = turnRules,
) {
	const result = rules.decide(state, intent(state, kind), outcomes);
	if (result.kind !== "accepted") throw new Error(result.reason);
	return {
		game: result.events.reduce(rules.apply, state),
		events: result.events,
	};
}

function d20(value: number): Outcome {
	return { kind: "d20", value };
}

function expectConserved(state: GameState) {
	for (const deck of ["city", "market"] as const) {
		const { draw, discard, inFlight } = state.decks[deck];
		const cards = [
			...draw,
			...discard,
			...(inFlight === null ? [] : [inFlight]),
		];
		expect(cards.sort()).toEqual(deckOrder[deck]);
	}
}

const ownedPermits = {
	P01: { owner: "a", stage: 1 },
	P03: { owner: "a", pledged: true },
	P05: { owner: "a", stage: 2 },
	P07: { owner: "b", stage: 3 },
	P04: { owner: "a" },
	P14: { owner: "a" },
	P22: { owner: "a", pledged: true },
} satisfies Record<string, Partial<PermitState>>;

type CardCase = {
	card: string;
	deck: DeckId;
	change: number;
	destination: number;
	start?: number;
	roll?: number;
	hold?: boolean;
	permits?: Record<string, Partial<PermitState>>;
	phase?: GameState["phase"];
};

const cases: readonly CardCase[] = [
	{ card: "CITY-01", deck: "city", change: 45, destination: 2 },
	{ card: "CITY-02", deck: "city", change: -35, destination: 2 },
	{ card: "CITY-03", deck: "city", change: 40, destination: 2 },
	{
		card: "CITY-04",
		deck: "city",
		change: 15,
		destination: 2,
		permits: { P12: { owner: "a", pledged: true } },
	},
	{
		card: "CITY-04",
		deck: "city",
		change: 40,
		destination: 2,
		permits: { P12: { owner: "a" } },
	},
	{ card: "CITY-05", deck: "city", change: 0, destination: 0 },
	{ card: "CITY-06", deck: "city", change: 30, destination: 2 },
	{ card: "CITY-07", deck: "city", change: -36, destination: 2 },
	{
		card: "CITY-08",
		deck: "city",
		change: 0,
		destination: 22,
		start: 14,
		roll: 2,
	},
	{ card: "CITY-09", deck: "city", change: -25, destination: 2 },
	{ card: "CITY-10", deck: "city", change: 0, destination: 10, hold: true },
	{ card: "MARKET-01", deck: "market", change: 70, destination: 8 },
	{ card: "MARKET-02", deck: "market", change: -45, destination: 8 },
	{ card: "MARKET-03", deck: "market", change: 30, destination: 8 },
	{ card: "MARKET-04", deck: "market", change: -54, destination: 8 },
	{ card: "MARKET-05", deck: "market", change: 35, destination: 8 },
	{
		card: "MARKET-06",
		deck: "market",
		change: 0,
		destination: 12,
		phase: "permitArrival",
		permits: { P12: { owner: "b" }, P26: { owner: "b" } },
	},
	{ card: "MARKET-07", deck: "market", change: -55, destination: 8 },
	{ card: "MARKET-08", deck: "market", change: 150, destination: 0 },
	{ card: "MARKET-09", deck: "market", change: 50, destination: 8 },
	{ card: "MARKET-10", deck: "market", change: 25, destination: 8 },
	{
		card: "MARKET-10",
		deck: "market",
		change: 10,
		destination: 8,
		permits: { P09: { owner: "a" } },
	},
];

describe("card effects", () => {
	it.each(cases)(
		"executes $card for a credit change of $change",
		({
			card,
			deck,
			change,
			destination,
			start = 0,
			roll = deck === "city" ? 2 : 8,
			hold = false,
			permits = {},
			phase = "finalManagement",
		}) => {
			const initial = setPermits(setPlayer(game(), "a", { position: start }), {
				...ownedPermits,
				...permits,
			});
			const state = {
				...initial,
				decks: {
					...initial.decks,
					[deck]: { ...initial.decks[deck], draw: withCardFirst(deck, card) },
				},
			};
			const result = commit(state, "roll", [d20(roll)]);
			expect(result.game.players[0]).toMatchObject({
				position: destination,
				cash: 1050 + change,
				inspectionHold: hold,
			});
			expect(result.game.players.slice(1)).toEqual(state.players.slice(1));
			expect(result.game.permits).toEqual(state.permits);
			expect(result.game).toMatchObject({
				phase,
				roll,
				round: 1,
				activeSeat: "a",
				obligation: null,
			});
			expect(result.game.decks[deck]).toEqual({
				draw: state.decks[deck].draw.slice(1),
				discard: [card],
				inFlight: null,
			});
			const otherDeck = deck === "city" ? "market" : "city";
			expect(result.game.decks[otherDeck]).toEqual(state.decks[otherDeck]);
			expect(
				result.events.filter(({ kind }) => kind === "cardRevealed"),
			).toEqual([
				{ kind: "cardRevealed", deck, card, tile: (start + roll) % 30 },
			]);
			expectConserved(result.game);
			if (card === "MARKET-06") {
				expect(result.game.pendingPermit).toEqual({
					kind: "rent",
					seat: "a",
					owner: "b",
					permit: "P12",
					tile: 12,
					roll: 8,
				});
				expect(result.events).toContainEqual(
					expect.objectContaining({
						kind: "moved",
						from: 8,
						path: [9, 10, 11, 12],
						destination: 12,
					}),
				);
				expect(
					result.events.findIndex(({ kind }) => kind === "cardDiscarded"),
				).toBeLessThan(
					result.events.findIndex(({ kind }) => kind === "permitArrived"),
				);
			} else {
				expect(result.game.pendingPermit).toBeNull();
			}
		},
	);

	it("replays the golden forward and backward paths without a second Hub reward", () => {
		const initial = setPlayer(game(), "a", { position: 27 });
		const result = commit(
			{
				...initial,
				decks: {
					...initial.decks,
					city: {
						...initial.decks.city,
						draw: withCardFirst("city", "CITY-05"),
					},
				},
			},
			"roll",
			[d20(5)],
		);
		expect(result.events.filter(({ kind }) => kind === "moved")).toMatchObject([
			{ from: 27, path: [28, 29, 0, 1, 2], destination: 2, hubCrossings: 1 },
			{ from: 2, path: [1, 0], destination: 0, hubCrossings: 0 },
		]);
		expect(
			result.events.filter(({ kind }) => kind === "creditsChanged"),
		).toEqual([
			{ kind: "creditsChanged", seat: "a", amount: 150, reason: "hub" },
		]);
		expect(result.game.players[0]).toMatchObject({ position: 0, cash: 1200 });
		expect(result.game.decks.city.discard).toEqual(["CITY-05"]);
	});

	it("discards each movement card before revealing a chained card and stops a 2 → 8 → 2 loop", () => {
		const effects: Record<string, Effect> = {
			"CITY-01": { op: "move_relative", steps: 6 },
			"MARKET-01": { op: "move_relative", steps: -6 },
		};
		const rules = createTurnRules({
			...content,
			events: content.events.map((card) => ({
				...card,
				effect: effects[card.id] ?? card.effect,
			})),
		});
		const result = commit(game(), "roll", [d20(2)], rules);
		expect(result.game).toMatchObject({
			visitedEvents: [2, 8],
			phase: "finalManagement",
			roll: 2,
		});
		expect(result.game.players[0]).toMatchObject({ position: 2, cash: 1050 });
		expect(
			result.events.filter(
				({ kind }) => kind === "cardRevealed" || kind === "cardDiscarded",
			),
		).toEqual([
			{ kind: "cardRevealed", card: "CITY-01", deck: "city", tile: 2 },
			{ kind: "cardDiscarded", card: "CITY-01", deck: "city" },
			{ kind: "cardRevealed", card: "MARKET-01", deck: "market", tile: 8 },
			{ kind: "cardDiscarded", card: "MARKET-01", deck: "market" },
		]);
		expectConserved(result.game);
		const next = commit(result.game, "endTurn", [], rules).game;
		expect(next).toMatchObject({ visitedEvents: [], roll: null });
		expect(
			commit(next, "roll", [d20(2)], rules).game.decks.city.discard,
		).toEqual(["CITY-01", "CITY-02"]);
	});

	it("keeps an unaffordable payment card in flight with a continuation", () => {
		const initial = setPlayer(game(), "a", { cash: 34 });
		const state = {
			...initial,
			decks: {
				...initial.decks,
				city: { ...initial.decks.city, draw: withCardFirst("city", "CITY-02") },
			},
		};
		const result = commit(state, "roll", [d20(2)]);
		expect(result.game).toMatchObject({
			phase: "debt",
			obligation: {
				payer: "a",
				creditor: { kind: "bank" },
				amount: 35,
				continuation: { nextPhase: "finalManagement", discardCard: "city" },
			},
			decks: { city: { discard: [], inFlight: "CITY-02" } },
		});
		expect(result.game.players[0]?.cash).toBe(34);
		expectConserved(result.game);
		expect(result.events.some(({ kind }) => kind === "cardDiscarded")).toBe(
			false,
		);
	});

	it.each(["city", "market"] as const)(
		"consumes all ten %s cards before requiring a reshuffle",
		(deck) => {
			const roll = d20(deck === "city" ? 2 : 8);
			let decks = game().decks;
			for (const [index, card] of deckOrder[deck].entries()) {
				const result = commit({ ...game(), decks }, "roll", [roll]);
				decks = result.game.decks;
				expect(decks[deck].discard.at(-1)).toBe(card);
				expect(decks[deck].draw).toHaveLength(9 - index);
				expect(decks[deck].inFlight).toBeNull();
				expectConserved(result.game);
			}
			const state = { ...game(), decks };
			const action = intent(state, "roll");
			const order = [...decks[deck].discard].reverse();
			const shuffle: Outcome = { kind: "deckShuffle", deck, order };
			for (const invalid of [
				[roll],
				[roll, { ...shuffle, order: order.slice(1) }],
				[roll, { ...shuffle, order: order.map(() => order[0] as string) }],
				[roll, { ...shuffle, order: [...order.slice(1), "STRANGER"] }],
				[roll, { ...shuffle, deck: deck === "city" ? "market" : "city" }],
				[roll, shuffle, d20(7)],
			] satisfies Outcome[][]) {
				expect(turnRules.decide(state, action, invalid)).toEqual({
					kind: "rejected",
					reason: "invalidOutcome",
				});
			}
			expect(state.decks[deck]).toEqual({
				draw: [],
				discard: deckOrder[deck],
				inFlight: null,
			});
			const result = commit(state, "roll", [roll, shuffle]);
			expect(result.events).toContainEqual({
				kind: "deckReshuffled",
				deck,
				order,
			});
			expect(result.game.decks[deck]).toEqual({
				draw: order.slice(1),
				discard: [order[0]],
				inFlight: null,
			});
			expectConserved(result.game);
		},
	);
});

describe("turn flow", () => {
	it("charges dues, enters debt if needed, and leaves Hub and Plaza without extra effects", () => {
		const state = game();
		const dues = commit(state, "roll", [d20(6)]).game;
		expect(dues.players[0]).toMatchObject({ position: 6, cash: 985 });
		expect(dues.phase).toBe("finalManagement");
		const unpaid = commit(setPlayer(state, "a", { cash: 64 }), "roll", [
			d20(6),
		]).game;
		expect(unpaid.players[0]).toMatchObject({ position: 6, cash: 64 });
		expect(unpaid).toMatchObject({
			phase: "debt",
			obligation: {
				amount: 65,
				continuation: { nextPhase: "finalManagement", discardCard: null },
			},
		});

		const plaza = commit(state, "roll", [d20(20)]).game;
		expect(plaza.players[0]).toMatchObject({ position: 20, cash: 1050 });
		expect(plaza).toMatchObject({
			phase: "finalManagement",
			activeSeat: "a",
			roll: 20,
		});
		const hub = commit(setPlayer(state, "a", { position: 29 }), "roll", [
			d20(1),
		]).game;
		expect(hub.players[0]).toMatchObject({ position: 0, cash: 1200 });
	});

	it("defers an inspection hold to the next turn and clears it once on pay or skip", () => {
		const state = {
			...game(),
			turnOrder: ["a", "b"],
			players: game().players.slice(0, 2),
		};
		const office = commit(state, "roll", [d20(10)]).game;
		expect(office.phase).toBe("finalManagement");
		expect(office.players[0]).toMatchObject({
			cash: 1050,
			position: 10,
			inspectionHold: true,
		});
		const other = commit(office, "endTurn").game;
		const otherPlayed = commit(other, "roll", [d20(20)]).game;
		const returning = commit(otherPlayed, "endTurn").game;
		expect(returning).toMatchObject({
			activeSeat: "a",
			phase: "inspection",
			round: 2,
			roll: null,
		});

		const skipped = commit(returning, "skipInspection").game;
		expect(skipped).toMatchObject({ phase: "finalManagement", roll: null });
		expect(skipped.players[0]).toMatchObject({
			cash: 1050,
			position: 10,
			inspectionHold: false,
		});
		expect(
			turnRules.decide(skipped, intent(skipped, "roll"), [d20(7)]),
		).toEqual({
			kind: "rejected",
			reason: "illegalAction",
		});
		expect(commit(skipped, "endTurn").game.activeSeat).toBe("b");

		const paid = commit(returning, "payInspection").game;
		expect(paid.phase).toBe("initialManagement");
		expect(paid.players[0]).toMatchObject({
			cash: 1005,
			inspectionHold: false,
		});
		expect(commit(paid, "roll", [d20(20)]).game.players[0]).toMatchObject({
			cash: 1155,
			position: 0,
			inspectionHold: false,
		});

		const unaffordable = commit(
			setPlayer(returning, "a", { cash: 44 }),
			"payInspection",
		).game;
		expect(unaffordable.players[0]).toMatchObject({
			cash: 44,
			inspectionHold: false,
		});
		expect(unaffordable).toMatchObject({
			phase: "debt",
			obligation: {
				amount: 45,
				continuation: { nextPhase: "initialManagement", discardCard: null },
			},
		});
	});

	it("starts the next eligible seat and detects a round wrap with both edge seats eliminated", () => {
		const state = setPlayer(setPlayer(game(), "a", { eliminated: true }), "d", {
			eliminated: true,
		});
		const before = {
			...state,
			activeSeat: "c",
			phase: "finalManagement" as const,
			roll: 9,
			visitedEvents: [8],
		};
		const result = commit(before, "endTurn").game;
		expect(result).toMatchObject({
			activeSeat: "b",
			phase: "initialManagement",
			round: 2,
			roll: null,
			visitedEvents: [],
		});
		const finite = commit(
			{ ...before, settings: { ...before.settings, roundLimit: 1 } },
			"endTurn",
		);
		expect(finite.game.phase).toBe("finished");
		expect(finite.events).toEqual([
			{ kind: "matchEnded", reason: "roundLimit" },
		]);
		const sole = commit(
			setPlayer(
				{ ...before, settings: { ...before.settings, roundLimit: null } },
				"b",
				{ eliminated: true },
			),
			"endTurn",
		);
		expect(sole.game.phase).toBe("finished");
		expect(sole.events).toEqual([
			{ kind: "matchEnded", reason: "lastSurvivor" },
		]);
	});

	it("rejects wrong actors, illegal phases, and missing, malformed, unused or excessive outcomes", () => {
		const state = game();
		expect(turnRules.parseAction({ kind: "roll", value: 1 })).toBeNull();
		expect(turnRules.parseAction({ kind: "continue" })).toBeNull();
		expect(
			turnRules.decide(state, intent(state, "roll", "b"), [d20(1)]),
		).toEqual({
			kind: "rejected",
			reason: "wrongActor",
		});
		const phases = [
			"inspection",
			"arrival",
			"permitArrival",
			"purchase",
			"auction",
			"debt",
			"finalManagement",
			"finished",
		] as const;
		for (const phase of phases) {
			const changed = { ...state, phase };
			expect(
				turnRules.decide(changed, intent(changed, "roll"), [d20(1)]),
			).toEqual({
				kind: "rejected",
				reason: "illegalAction",
			});
		}
		for (const kind of [
			"payInspection",
			"skipInspection",
			"endTurn",
		] as const) {
			expect(turnRules.decide(state, intent(state, kind), [])).toEqual({
				kind: "rejected",
				reason: "illegalAction",
			});
		}
		const rollout = intent(state, "roll");
		for (const invalid of [
			[],
			[d20(0)],
			[d20(21)],
			[d20(1.5)],
			[d20(NaN)],
			[d20(20), d20(1)],
			[d20(2), { kind: "deckShuffle", deck: "city", order: deckOrder.city }],
			[{ kind: "d20", value: 20, extra: true } as Outcome],
		] satisfies Outcome[][]) {
			expect(turnRules.decide(state, rollout, invalid)).toEqual({
				kind: "rejected",
				reason: "invalidOutcome",
			});
		}
		const ending = commit(state, "roll", [d20(20)]).game;
		expect(
			turnRules.decide(ending, intent(ending, "endTurn"), [d20(1)]),
		).toEqual({
			kind: "rejected",
			reason: "invalidOutcome",
		});
		expect(state).toEqual(game());
	});

	it("opens a purchase handoff for a free permit and finishes on own or pledged permits", () => {
		const state = game();
		const result = commit(state, "roll", [d20(1)]).game;
		expect(result).toMatchObject({
			phase: "purchase",
			pendingPermit: {
				kind: "purchase",
				seat: "a",
				permit: "P01",
				tile: 1,
				roll: 1,
			},
		});
		for (const permit of [
			{ owner: "a" },
			{ owner: "b", pledged: true },
		] satisfies Partial<PermitState>[]) {
			const noCharge = commit(setPermits(state, { P01: permit }), "roll", [
				d20(1),
			]).game;
			expect(noCharge).toMatchObject({
				phase: "finalManagement",
				pendingPermit: null,
			});
			expect(noCharge.players[0]?.cash).toBe(1050);
		}
	});
});
