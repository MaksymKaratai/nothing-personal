import { describe, expect, it } from "vitest";
import { defaultSettings } from "../content";
import { gameRules } from "./game";
import { type GameState, initialState, type PermitState } from "./state";
import {
	applyTradeEvent,
	decideTrade,
	parseTradeAction,
	previewTrade,
	type TradeAction,
	tradeLegalActions,
} from "./trades";

const holdings: Record<string, Partial<PermitState>> = {
	P01: { owner: "a", stage: 2 },
	P03: { owner: "a" },
	P04: { owner: "a" },
	P05: { owner: "b" },
	P09: { owner: "a", pledged: true },
	P12: { owner: "a" },
	P14: { owner: "b" },
	P26: { owner: "b" },
};

const proposal = {
	kind: "proposeTrade",
	from: { seat: "a", credits: 40, permits: ["P03", "P04", "P12"] },
	to: { seat: "b", credits: 25, permits: ["P05"] },
} as const;

const response = {
	offerId: JSON.stringify(["a", "offer-a"]),
	offerRevision: 0,
} as const;

function game(phase: GameState["phase"] = "initialManagement"): GameState {
	const state = initialState({
		room: "trades",
		settings: defaultSettings,
		seats: [
			{ id: "a", name: "A", marker: "circle" },
			{ id: "b", name: "B", marker: "square" },
			{ id: "c", name: "C", marker: "triangle" },
		],
		turnOrder: ["a", "b", "c"],
		deckOrder: { city: [], market: [] },
	});
	return {
		...state,
		phase,
		players: state.players.map((player) => ({
			...player,
			cash: player.id === "a" ? 100 : 60,
		})),
		permits: state.permits.map((permit) => ({
			...permit,
			...holdings[permit.id],
		})),
	};
}

function decide(state: GameState, actor: string, action: TradeAction) {
	return decideTrade(state, {
		room: state.room,
		id: action.kind === "proposeTrade" ? "offer-a" : "reply",
		expectedRevision: state.revision,
		actor,
		action,
	});
}

function act(state: GameState, actor: string, action: TradeAction) {
	const result = decide(state, actor, action);
	if (result.kind === "rejected")
		throw new Error(`Rejected ${action.kind}: ${result.reason}`);
	return result.events.reduce(applyTradeEvent, state);
}

function currentOffer(phase?: GameState["phase"]) {
	return act(game(phase), "a", proposal);
}

function counter(state: GameState) {
	return act(state, "b", {
		kind: "counterTrade",
		...response,
		from: proposal.to,
		to: proposal.from,
	});
}

describe("trade offers", () => {
	it("uses the same atomic exchange for preview and settlement", () => {
		const state = currentOffer();
		const preview = previewTrade(state, proposal);
		expect(preview).toEqual({
			valid: true,
			from: {
				seat: "a",
				cashAfter: 85,
				before: {
					completeDistricts: ["canal"],
					activeBusinesses: 2,
					activeTransit: 1,
					activeServices: 1,
				},
				after: {
					completeDistricts: [],
					activeBusinesses: 2,
					activeTransit: 0,
					activeServices: 0,
				},
			},
			to: {
				seat: "b",
				cashAfter: 75,
				before: {
					completeDistricts: [],
					activeBusinesses: 1,
					activeTransit: 1,
					activeServices: 1,
				},
				after: {
					completeDistricts: [],
					activeBusinesses: 1,
					activeTransit: 2,
					activeServices: 2,
				},
			},
		});
		const accept = { kind: "acceptTrade", ...response } as const;
		expect(decide(state, "a", accept)).toMatchObject({
			kind: "rejected",
			reason: "wrongActor",
		});
		expect(decide(state, "b", accept)).toEqual({
			kind: "accepted",
			events: [{ kind: "tradeAccepted", offer: state.offer }],
		});
		const traded = act(state, "b", accept);
		expect(traded.offer).toBeNull();
		expect(traded.bankFlow).toBe(state.bankFlow);
		expect(traded.players.map(({ cash }) => cash)).toEqual([85, 75, 60]);
		for (const id of proposal.from.permits)
			expect(traded.permits.find((permit) => permit.id === id)?.owner).toBe(
				"b",
			);
		expect(traded.permits.find(({ id }) => id === "P05")?.owner).toBe("a");
		expect(traded.permits.find(({ id }) => id === "P01")).toMatchObject({
			owner: "a",
			stage: 2,
		});
		expect(decide(traded, "b", accept)).toMatchObject({ kind: "rejected" });
	});

	it("accepts one offer at a time from the active seat during management", () => {
		const state = game();
		expect(
			decide(state, "b", { ...proposal, from: proposal.to, to: proposal.from }),
		).toMatchObject({ kind: "rejected", reason: "wrongActor" });
		expect(decide(game("auction"), "a", proposal)).toMatchObject({
			kind: "rejected",
		});
		expect(decide(game("debt"), "a", proposal)).toMatchObject({
			kind: "rejected",
		});
		expect(decide(currentOffer(), "a", proposal)).toMatchObject({
			kind: "rejected",
		});
		expect(
			tradeLegalActions(state, "a")
				.filter(({ disabledReason }) => !disabledReason)
				.every(({ action }) => decide(state, "a", action).kind === "accepted"),
		).toBe(true);
		expect(tradeLegalActions(state, "b")).toEqual([]);
	});

	it("rejects ineligible permits, duplicate assets, empty offers and both gross shortfalls", () => {
		const state = game();
		const invalid: TradeAction[] = [
			{ ...proposal, from: { ...proposal.from, credits: 101 } },
			{ ...proposal, to: { ...proposal.to, credits: 61 } },
			{ ...proposal, from: { ...proposal.from, credits: -1 } },
			{ ...proposal, from: { ...proposal.from, permits: ["P03", "P03"] } },
			{ ...proposal, to: { ...proposal.to, permits: ["P03"] } },
			{ ...proposal, from: { ...proposal.from, permits: ["P01"] } },
			{ ...proposal, from: { ...proposal.from, permits: ["P09"] } },
			{ ...proposal, from: { ...proposal.from, permits: ["P05"] } },
			{ ...proposal, from: { ...proposal.from, permits: ["P000"] } },
			{ ...proposal, to: { ...proposal.to, seat: "a" } },
			{ ...proposal, to: { ...proposal.to, seat: "unknown" } },
			{
				kind: "proposeTrade",
				from: { seat: "a", credits: 0, permits: [] },
				to: { seat: "b", credits: 0, permits: [] },
			},
		];
		for (const action of invalid)
			expect(decide(state, "a", action)).toMatchObject({
				kind: "rejected",
				reason: "illegalAction",
			});
		const eliminated = {
			...state,
			players: state.players.map((player) =>
				player.id === "b" ? { ...player, eliminated: true } : player,
			),
		};
		expect(decide(eliminated, "a", proposal)).toMatchObject({
			kind: "rejected",
		});
	});

	it("revalidates both cash and permit eligibility at acceptance", () => {
		const state = currentOffer();
		const short = {
			...state,
			players: state.players.map((player) =>
				player.id === "a" ? { ...player, cash: 39 } : player,
			),
		};
		const pledged = {
			...state,
			permits: state.permits.map((permit) =>
				permit.id === "P03" ? { ...permit, pledged: true } : permit,
			),
		};
		for (const changed of [short, pledged]) {
			expect(
				decide(changed, "b", { kind: "acceptTrade", ...response }),
			).toMatchObject({ kind: "rejected" });
			expect(previewTrade(changed, proposal)).toMatchObject({ valid: false });
		}
	});

	it("swaps response roles on counter and rejects stale or unrelated responses", () => {
		const state = currentOffer();
		const counterAction = {
			kind: "counterTrade",
			...response,
			from: proposal.to,
			to: proposal.from,
		} as const;
		expect(decide(state, "c", counterAction)).toMatchObject({
			kind: "rejected",
			reason: "wrongActor",
		});
		expect(
			decide(state, "b", {
				...counterAction,
				to: { seat: "c", credits: 5, permits: [] },
			}),
		).toMatchObject({ kind: "rejected" });
		const countered = counter(state);
		expect(countered.offer).toEqual({
			id: response.offerId,
			revision: 1,
			initiator: "a",
			from: proposal.to,
			to: proposal.from,
		});
		expect(
			decide(countered, "a", {
				kind: "counterTrade",
				...response,
				from: proposal.from,
				to: proposal.to,
			}),
		).toMatchObject({ kind: "rejected", reason: "staleRevision" });
		expect(
			decide(countered, "a", {
				kind: "acceptTrade",
				offerId: "other-id",
				offerRevision: 1,
			}),
		).toMatchObject({ kind: "rejected", reason: "staleRevision" });
		expect(
			tradeLegalActions(countered, "a").map(({ action }) => action.kind),
		).toEqual(["cancelTrade", "acceptTrade", "rejectTrade", "counterTrade"]);
		expect(tradeLegalActions(countered, "b")).toEqual([]);
		expect(
			act(countered, "a", {
				kind: "rejectTrade",
				offerId: response.offerId,
				offerRevision: 1,
			}).offer,
		).toBeNull();
	});

	it("keeps offers from different initiators distinct when their command IDs match", () => {
		const original = currentOffer();
		const rejected = act(original, "b", { kind: "rejectTrade", ...response });
		const nextTurn = {
			...rejected,
			activeSeat: "c",
			revision: rejected.revision + 1,
		};
		const replacement = act(nextTurn, "c", {
			...proposal,
			from: { seat: "c", credits: 40, permits: [] },
		});
		expect(replacement.offer?.id).not.toBe(original.offer?.id);
		expect(
			decide(replacement, "b", { kind: "acceptTrade", ...response }),
		).toMatchObject({
			kind: "rejected",
			reason: "staleRevision",
		});
	});

	it.each(["initialManagement", "finalManagement"] as const)(
		"preserves initiator cancellation during %s after a counter",
		(phase) => {
			const state = counter(currentOffer(phase));
			const cancel = {
				kind: "cancelTrade",
				offerId: response.offerId,
				offerRevision: 1,
			} as const;
			expect(decide(state, "b", cancel)).toMatchObject({
				kind: "rejected",
				reason: "wrongActor",
			});
			const cancelled = act(state, "a", cancel);
			expect(cancelled.offer).toBeNull();
			expect(cancelled.players).toBe(state.players);
			expect(cancelled.permits).toBe(state.permits);
		},
	);

	it("freezes management and allows ending the turn only in final management", () => {
		const initial = counter(currentOffer());
		const actions = gameRules
			.legalActions(initial, "a")
			.map(({ action }) => action.kind);
		expect(actions).toEqual([
			"cancelTrade",
			"acceptTrade",
			"rejectTrade",
			"counterTrade",
		]);
		const final = { ...initial, phase: "finalManagement" } as const;
		expect(
			gameRules.legalActions(final, "a").map(({ action }) => action.kind),
		).toContain("endTurn");
		const result = gameRules.decide(
			final,
			{
				room: final.room,
				actor: "a",
				expectedRevision: final.revision,
				id: "end",
				action: { kind: "endTurn" },
			},
			[],
		);
		if (result.kind === "rejected")
			throw new Error(`Rejected endTurn: ${result.reason}`);
		const ended = result.events.reduce(gameRules.apply, final);
		expect(ended.offer).toBeNull();
		expect(ended.activeSeat).toBe("b");
	});

	it("strictly parses offer IDs, revisions and sides", () => {
		expect(parseTradeAction(proposal)).toEqual(proposal);
		expect(parseTradeAction({ kind: "acceptTrade", ...response })).toEqual({
			kind: "acceptTrade",
			...response,
		});
		for (const invalid of [
			{ kind: "acceptTrade", offerId: "offer-a" },
			{ kind: "acceptTrade", offerId: "", offerRevision: 0 },
			{ kind: "cancelTrade", ...response, offerRevision: -1 },
			{ kind: "cancelTrade", ...response, offerRevision: 0.5 },
			{ kind: "rejectTrade", ...response, from: proposal.from },
			{ ...proposal, from: { ...proposal.from, credits: "40" } },
			{ ...proposal, from: { ...proposal.from, permits: [1] } },
			{ ...proposal, from: { ...proposal.from, pledged: false } },
		])
			expect(parseTradeAction(invalid)).toBeNull();
	});
});
