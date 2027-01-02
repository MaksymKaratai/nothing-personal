import { describe, expect, it } from "vitest";
import { content, defaultSettings, digest } from "../content";
import { createGameOutcomeSource } from "../session/turn-outcomes";
import { quoteManagement, quoteRent } from "./economy";
import { type GameAction, gameRules } from "./game";
import type { Intent, Outcome } from "./rules";
import { quoteScore, scoreMatch } from "./scoring";
import {
	type DeckId,
	type GameState,
	initialState,
	type PermitState,
	type PlayerState,
} from "./state";

function game(seatCount = 2, roundLimit: number | null = null): GameState {
	const seats = Array.from({ length: seatCount }, (_, index) => {
		const id = "abcdef"[index] ?? "other";
		return { id, name: id, marker: id };
	});
	return initialState({
		room: "economy-test",
		settings: { ...defaultSettings, roundLimit, playerCap: seatCount },
		seats,
		turnOrder: seats.map(({ id }) => id),
		deckOrder: {
			city: content.events
				.filter(({ deck }) => deck === "city")
				.map(({ id }) => id),
			market: content.events
				.filter(({ deck }) => deck === "market")
				.map(({ id }) => id),
		},
	});
}

function player(
	state: GameState,
	seat: string,
	change: Partial<PlayerState>,
): GameState {
	return {
		...state,
		players: state.players.map((p) =>
			p.id === seat ? { ...p, ...change } : p,
		),
	};
}

function holds(
	state: GameState,
	owner: string,
	holdings: Record<string, Partial<PermitState>>,
): GameState {
	return {
		...state,
		permits: state.permits.map((permit) =>
			holdings[permit.id]
				? { ...permit, owner, ...holdings[permit.id] }
				: permit,
		),
	};
}

function nextCard(state: GameState, deck: DeckId, card: string): GameState {
	const pile = state.decks[deck];
	return {
		...state,
		decks: {
			...state.decks,
			[deck]: {
				...pile,
				draw: [card, ...pile.draw.filter((id) => id !== card)],
			},
		},
	};
}

function command(
	state: GameState,
	action: GameAction,
	actor = state.activeSeat,
): Intent<GameAction> {
	return {
		room: state.room,
		actor,
		id: `intent-${state.revision}`,
		expectedRevision: state.revision,
		action,
	};
}

function commit(
	state: GameState,
	action: GameAction,
	outcomes: readonly Outcome[] = [],
	actor?: string,
) {
	const decision = gameRules.decide(
		state,
		command(state, action, actor),
		outcomes,
	);
	if (decision.kind === "rejected")
		throw new Error(`${action.kind} rejected: ${decision.reason}`);
	return {
		state: {
			...decision.events.reduce(gameRules.apply, state),
			revision: state.revision + 1,
		},
		events: decision.events,
	};
}

function roll(state: GameState, value: number) {
	return commit(state, { kind: "roll" }, [{ kind: "d20", value }]);
}

const bankruptcy = { kind: "declareBankruptcy", confirmed: true } as const;

describe("economy quotes and settlement", () => {
	it("rounds district rent, counts the owner's active network, and ignores own or pledged landings", () => {
		const state = holds(game(3), "b", {
			P01: { stage: 1 },
			P03: {},
			P04: {},
			P14: {},
			P22: {},
			P12: {},
			P26: {},
		});
		expect(quoteRent(state, "P01", "a", 8)?.amount).toBe(25);
		expect(quoteRent(state, "P03", "a", 8)?.amount).toBe(13);
		expect(quoteRent(state, "P01", "b", 8)).toBeNull();
		expect(quoteRent(state, "P04", "a", 8)?.amount).toBe(82);
		expect(quoteRent(state, "P12", "a", 8)?.amount).toBe(56);
		expect(quoteRent(state, "P12", "a", 20)?.amount).toBe(140);
		const split = holds(state, "c", { P14: {}, P26: {} });
		expect(quoteRent(split, "P04", "a", 8)?.amount).toBe(48);
		expect(quoteRent(split, "P12", "a", 20)?.amount).toBe(60);
		const pledged = holds(split, "b", {
			P03: { pledged: true },
			P22: { pledged: true },
		});
		expect(quoteRent(pledged, "P01", "a", 8)?.amount).toBe(20);
		expect(quoteRent(pledged, "P03", "a", 8)).toBeNull();
		expect(quoteRent(pledged, "P04", "a", 8)?.amount).toBe(22);
		expect(roll(pledged, 3).state.phase).toBe("finalManagement");
		expect(roll(pledged, 3).state.players[0]?.cash).toBe(1050);
	});

	it("pays chained service rent from the original roll with no bank flow", () => {
		const initial = nextCard(
			holds(game(), "b", { P12: {}, P26: {} }),
			"market",
			"MARKET-06",
		);
		const { state, events } = roll(initial, 8);
		expect(events).toContainEqual(
			expect.objectContaining({
				kind: "moved",
				from: 8,
				path: [9, 10, 11, 12],
			}),
		);
		expect(events).toContainEqual(
			expect.objectContaining({
				kind: "obligationSettled",
				obligation: expect.objectContaining({
					amount: 56,
					creditor: { kind: "player", seat: "b" },
				}),
			}),
		);
		expect(state).toMatchObject({
			phase: "finalManagement",
			roll: 8,
			bankFlow: 0,
			players: [{ position: 12, cash: 994 }, { cash: 1106 }],
		});
		expect(state.decks.market.discard).toEqual(["MARKET-06"]);
	});

	it("permits uneven development, rounds resale and redemption, and preserves stages after lost completion", () => {
		let state = holds(game(), "a", { P01: {}, P03: {} });
		const upgrade = { kind: "upgrade", permit: "P01" } as const;
		for (const stage of [1, 2, 3]) {
			expect(quoteManagement(state, "a", upgrade)?.credits).toBe(-65);
			state = commit(state, upgrade).state;
			expect(state.permits.find(({ id }) => id === "P01")?.stage).toBe(stage);
		}
		expect(quoteManagement(state, "a", upgrade)).toBeNull();
		expect(
			quoteManagement(state, "a", { kind: "pledge", permit: "P01" }),
		).toBeNull();
		expect(
			quoteManagement(player(state, "a", { cash: 64 }), "a", {
				kind: "upgrade",
				permit: "P03",
			}),
		).toBeNull();
		const pledge = { kind: "pledge", permit: "P03" } as const;
		const redeem = { kind: "redeem", permit: "P03" } as const;
		expect(quoteManagement(state, "a", pledge)?.credits).toBe(47);
		state = commit(state, pledge).state;
		expect(quoteRent(state, "P01", "b", 8)?.amount).toBe(70);
		expect(quoteManagement(state, "a", redeem)?.credits).toBe(-57);
		expect(
			quoteManagement(player(state, "a", { cash: 56 }), "a", redeem),
		).toBeNull();
		const downgrade = { kind: "downgrade", permit: "P01" } as const;
		expect(quoteManagement(state, "a", downgrade)?.credits).toBe(32);
		state = commit(state, downgrade).state;
		expect(quoteManagement(state, "a", upgrade)).toBeNull();
		state = commit(state, redeem).state;
		expect(quoteRent(state, "P01", "b", 8)?.amount).toBe(50);
		expect(quoteManagement(state, "a", upgrade)?.credits).toBe(-65);
		expect(
			quoteManagement(state, "a", { kind: "sellToBank", permit: "P03" }),
		).toBeNull();
	});

	it("opens an auction immediately when purchase is unaffordable", () => {
		const { state, events } = roll(player(game(), "a", { cash: 79 }), 1);
		expect(state.phase).toBe("auction");
		expect(state.timerGeneration).toBe(1);
		expect(events.at(-1)).toEqual({
			kind: "auctionOpened",
			permit: "P01",
			reason: "unaffordable",
		});
		expect(events.some(({ kind }) => kind === "purchaseOpened")).toBe(false);
	});
});

describe("debt, elimination and finish", () => {
	it("offers liquidation options in debt and settles the exact bank charge once", async () => {
		const initial = holds(player(game(), "a", { cash: 25 }), "a", { P01: {} });
		const raised = roll(initial, 6).state;
		expect(raised).toMatchObject({
			phase: "debt",
			obligation: {
				payer: "a",
				creditor: { kind: "bank" },
				amount: 65,
				continuation: { nextPhase: "finalManagement", discardCard: null },
			},
		});
		expect(
			gameRules.legalActions(raised, "a").map(({ action }) => action.kind),
		).toEqual(["pledge", "sellToBank", "declareBankruptcy"]);
		expect(gameRules.legalActions(raised, "b")).toEqual([]);
		for (const action of [
			{ kind: "roll" },
			{ kind: "upgrade", permit: "P01" },
			{ kind: "redeem", permit: "P01" },
			{ kind: "endTurn" },
		] as const) {
			const before = await digest(raised);
			expect(gameRules.decide(raised, command(raised, action), []).kind).toBe(
				"rejected",
			);
			expect(await digest(raised)).toBe(before);
		}
		const { state: paid, events } = commit(raised, {
			kind: "pledge",
			permit: "P01",
		});
		expect(
			events.filter(({ kind }) => kind === "obligationSettled"),
		).toHaveLength(1);
		expect(paid).toMatchObject({
			phase: "finalManagement",
			obligation: null,
			bankFlow: 25,
			players: [{ cash: 0 }, { cash: 1050 }],
		});
		expect(
			gameRules.decide(
				paid,
				command(paid, { kind: "pledge", permit: "P01" }),
				[],
			).kind,
		).toBe("rejected");
		const sold = commit(raised, { kind: "sellToBank", permit: "P01" }).state;
		expect(sold.permits.find(({ id }) => id === "P01")).toMatchObject({
			owner: null,
			pledged: false,
			stage: 0,
		});
		expect(sold.players[0]?.cash).toBe(0);
	});

	it("rechecks after each action, resumes inspection, and discards an in-flight debt card", () => {
		const initial = holds(
			player({ ...game(), phase: "inspection" }, "a", {
				cash: 3,
				inspectionHold: true,
			}),
			"a",
			{ P01: { stage: 1 }, P03: {} },
		);
		const debt = commit(initial, { kind: "payInspection" }).state;
		const partiallyRaised = commit(debt, { kind: "downgrade", permit: "P01" });
		expect(partiallyRaised.events.map(({ kind }) => kind)).toEqual([
			"permitManaged",
		]);
		expect(partiallyRaised.state).toMatchObject({
			phase: "debt",
			players: [{ cash: 35, inspectionHold: false }, {}],
		});
		const resumed = commit(partiallyRaised.state, {
			kind: "pledge",
			permit: "P03",
		}).state;
		expect(resumed).toMatchObject({
			phase: "initialManagement",
			obligation: null,
			players: [{ cash: 37 }, {}],
		});
		const cardDebt = roll(
			nextCard({ ...initial, phase: "initialManagement" }, "city", "CITY-02"),
			2,
		).state;
		expect(cardDebt.decks.city.inFlight).toBe("CITY-02");
		const cardPaid = commit(cardDebt, {
			kind: "downgrade",
			permit: "P01",
		}).state;
		expect(cardPaid).toMatchObject({
			phase: "finalManagement",
			obligation: null,
			players: [{ cash: 0 }, {}],
		});
		expect(cardPaid.decks.city).toMatchObject({
			inFlight: null,
			discard: ["CITY-02"],
		});
	});

	it("forgives unpaid bank debt and resets all holdings and in-flight work at round wrap", () => {
		let initial = { ...game(4, 1), activeSeat: "d" };
		initial = player(player(initial, "c", { eliminated: true, cash: 0 }), "d", {
			cash: 25,
		});
		initial = holds(initial, "d", {
			P01: { stage: 2 },
			P03: { pledged: true },
			P04: {},
		});
		const debt = roll(nextCard(initial, "city", "CITY-02"), 2).state;
		expect(
			gameRules.parseAction({ kind: "declareBankruptcy", confirmed: false }),
		).toBeNull();
		const { state, events } = commit(debt, bankruptcy);
		expect(events[0]).toEqual({
			kind: "playerEliminated",
			payer: "d",
			creditor: { kind: "bank" },
			paid: 25,
			forgiven: 10,
		});
		expect(events).toContainEqual({ kind: "matchEnded", reason: "roundLimit" });
		expect(state).toMatchObject({
			phase: "finished",
			result: { winners: ["a", "b"] },
			obligation: null,
			pendingPermit: null,
			offer: null,
			bankFlow: 25,
		});
		expect(state.decks.city).toMatchObject({
			inFlight: null,
			discard: ["CITY-02"],
		});
		expect(
			state.permits.filter(({ id }) => ["P01", "P03", "P04"].includes(id)),
		).toEqual(
			["P01", "P03", "P04"].map((id) => ({
				id,
				owner: null,
				stage: 0,
				pledged: false,
			})),
		);
		expect(state.players.find(({ id }) => id === "d")).toMatchObject({
			cash: 0,
			eliminated: true,
		});
		expect(gameRules.legalActions(state, "a")).toEqual([]);
		expect(
			gameRules.decide(state, command(state, { kind: "roll" }, "a"), []).kind,
		).toBe("rejected");
	});

	it("transfers remaining cash to a player creditor and skips eliminated seats", () => {
		let initial = player(player(game(4), "a", { cash: 7 }), "b", {
			eliminated: true,
			cash: 0,
		});
		initial = holds(initial, "c", { P01: {} });
		const debt = roll(initial, 1).state;
		expect(debt.obligation).toMatchObject({
			amount: 10,
			creditor: { kind: "player", seat: "c" },
		});
		const { state } = commit(debt, bankruptcy);
		expect(state).toMatchObject({
			bankFlow: 0,
			phase: "initialManagement",
			activeSeat: "c",
			players: [{ cash: 0, eliminated: true }, {}, { cash: 1057 }, {}],
		});
		expect(gameRules.legalActions(state, "a")).toEqual([]);
	});

	it("uses floor per stage and breaks score ties by cash then active business count", () => {
		const stageTwo = holds(player(game(), "a", { cash: 100 }), "a", {
			P01: { stage: 2 },
			P03: { pledged: true },
		});
		expect(quoteScore(stageTwo, "a")).toMatchObject({
			netWorth: 204,
			cash: 100,
			activeBusinesses: 1,
		});
		let tied = game(5);
		tied = player(tied, "c", { cash: 848 });
		tied = player(tied, "d", { cash: 1050, eliminated: true });
		tied = holds(tied, "a", { P01: { pledged: true } });
		tied = holds(tied, "c", { P09: {}, P23: {} });
		expect(
			scoreMatch(tied).rankings.map(({ seat, rank }) => [seat, rank]),
		).toEqual([
			["a", 1],
			["b", 1],
			["e", 1],
			["c", 4],
			["d", 5],
		]);
		expect(scoreMatch(tied).winners).toEqual(["a", "b", "e"]);
		const equalWorth = holds(
			holds(game(), "a", { P04: {}, P12: {}, P26: {} }),
			"b",
			{ P09: {}, P23: {} },
		);
		expect(
			scoreMatch(equalWorth).rankings.map(
				({ seat, netWorth, activeBusinesses }) => [
					seat,
					netWorth,
					activeBusinesses,
				],
			),
		).toEqual([
			["b", 1252, 2],
			["a", 1252, 0],
		]);
	});
});

describe("generated economy action sequences", () => {
	it("preserves balances, title invariants, phase progress, and rejected digests", async () => {
		for (let seed = 1; seed <= 18; seed++) {
			let random = seed;
			const next = () => {
				random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
				return random >>> 8;
			};
			const outcomes = createGameOutcomeSource(() => next() % 240);
			const seatCount = 2 + (seed % 5);
			let state = game(seatCount, 4);
			for (let step = 0; step < 165 && state.phase !== "finished"; step++) {
				const timer = gameRules.timer?.forState(state);
				const actions = state.turnOrder.flatMap((actor) =>
					gameRules
						.legalActions(state, actor)
						.filter(({ disabledReason }) => disabledReason === null)
						.map(({ action }) => ({ actor, action })),
				);
				if (timer)
					actions.push({ actor: timer.actor, action: timer.expiration });
				expect(
					actions.length,
					`seed ${seed}, phase ${state.phase}`,
				).toBeGreaterThan(0);
				const illegal =
					state.phase === "debt" ? ({ kind: "roll" } as const) : bankruptcy;
				const before = await digest(state);
				expect(gameRules.decide(state, command(state, illegal), []).kind).toBe(
					"rejected",
				);
				expect(await digest(state)).toBe(before);
				const progress = actions.filter(({ action }) =>
					[
						"roll",
						"endTurn",
						"closeAuction",
						"buyPermit",
						"expirePurchase",
						"skipInspection",
						"payInspection",
						"acceptTrade",
					].includes(action.kind),
				);
				const pool = progress.length && next() % 3 !== 0 ? progress : actions;
				const chosen = pool[next() % pool.length];
				if (!chosen) throw new Error("Generated phase has no progress action");
				const supplied = await outcomes.supply(
					state,
					command(state, chosen.action, chosen.actor),
				);
				state = commit(state, chosen.action, supplied, chosen.actor).state;
				expect(
					state.players.every(
						({ cash }) => Number.isSafeInteger(cash) && cash >= 0,
					),
				).toBe(true);
				expect(
					state.players.reduce((sum, { cash }) => sum + cash, state.bankFlow),
				).toBe(seatCount * content.config.startingCash);
				expect(new Set(state.permits.map(({ id }) => id)).size).toBe(
					content.permits.length,
				);
				for (const { owner, pledged, stage } of state.permits) {
					if (owner === null)
						expect({ pledged, stage }).toEqual({ pledged: false, stage: 0 });
					else
						expect(
							state.players.find(({ id }) => id === owner)?.eliminated,
						).toBe(false);
					if (pledged) expect(stage).toBe(0);
				}
				expect(["arrival", "permitArrival"]).not.toContain(state.phase);
				expect(Boolean(state.obligation)).toBe(state.phase === "debt");
				expect(Boolean(state.pendingPermit)).toBe(
					state.phase === "auction" || state.phase === "purchase",
				);
			}
			expect(state.phase, `seed ${seed}`).toBe("finished");
			expect(state.result?.winners.length).toBeGreaterThan(0);
		}
	});
});
