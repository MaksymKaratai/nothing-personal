import { describe, expect, it } from "vitest";
import { defaultSettings } from "../content";
import {
	type AuctionAction,
	applyAuctionEvent,
	auctionLegalActions,
	decideAuction,
	parseAuctionAction,
	quoteBid,
	quotePurchase,
	resolvePurchaseArrival,
} from "./auctions";
import { type GameState, initialState } from "./state";

function purchaseArrival(cash = 80): GameState {
	const state = initialState({
		room: "market",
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
		phase: "purchase",
		pendingPermit: {
			kind: "purchase",
			seat: "a",
			tile: 1,
			permit: "P01",
			roll: 1,
		},
		players: state.players.map((player) =>
			player.id === "a" ? { ...player, cash } : player,
		),
	};
}

function decide(state: GameState, actor: string, action: AuctionAction) {
	return decideAuction(state, {
		room: state.room,
		id: "auction-command",
		expectedRevision: state.revision,
		actor,
		action,
	});
}

function act(state: GameState, actor: string, action: AuctionAction) {
	const result = decide(state, actor, action);
	if (result.kind === "rejected")
		throw new Error(`Rejected ${action.kind}: ${result.reason}`);
	return result.events.reduce(applyAuctionEvent, state);
}

function openPurchase(cash?: number) {
	const state = purchaseArrival(cash);
	return applyAuctionEvent(state, resolvePurchaseArrival(state));
}

function openAuction() {
	const state = openPurchase();
	return act(state, "a", {
		kind: "declinePurchase",
		generation: state.timerGeneration,
	});
}

function buyerCash(state: GameState, seat = "a") {
	return state.players.find(({ id }) => id === seat)?.cash;
}

function permitOwner(state: GameState) {
	return state.permits.find(({ id }) => id === "P01")?.owner;
}

describe("purchase", () => {
	it("applies listed price and assigns the permit in a single event", () => {
		const state = openPurchase();
		const action = { kind: "buyPermit", generation: 1 } as const;
		expect(quotePurchase(state)).toEqual({
			seat: "a",
			permit: "P01",
			price: 80,
			cashAfter: 0,
		});
		expect(
			auctionLegalActions(state, "a").map((item) => item.action.kind),
		).toEqual(["buyPermit", "declinePurchase"]);
		expect(auctionLegalActions(state, "b")).toEqual([]);
		expect(decide(state, "b", action)).toEqual({
			kind: "rejected",
			reason: "wrongActor",
		});
		const result = decide(state, "a", action);
		expect(result).toEqual({
			kind: "accepted",
			events: [
				{ kind: "permitPurchased", seat: "a", permit: "P01", price: 80 },
			],
		});
		const bought = act(state, "a", action);
		expect([
			bought.phase,
			permitOwner(bought),
			buyerCash(bought),
			bought.bankFlow,
		]).toEqual(["finalManagement", "a", 0, 80]);
		expect(bought.pendingPermit).toBeNull();
		expect(decide(bought, "a", action)).toMatchObject({ kind: "rejected" });
	});

	it("opens bidding directly when the visitor is short of the listed price", () => {
		const arrival = purchaseArrival(79);
		expect(resolvePurchaseArrival(arrival)).toEqual({
			kind: "auctionOpened",
			permit: "P01",
			reason: "unaffordable",
		});
		const auction = openPurchase(79);
		expect(auction.phase).toBe("auction");
		expect(auction.timerGeneration).toBe(1);
		expect(buyerCash(auction)).toBe(79);
		expect(permitOwner(auction)).toBeNull();
		expect(quoteBid(auction, "a")).toEqual({
			minimumBid: 10,
			availableCash: 79,
		});
	});

	it("opens a new generation on expiry and rejects stale purchase callbacks", () => {
		const state = openPurchase();
		const expiry = {
			kind: "expirePurchase",
			generation: state.timerGeneration,
		} as const;
		expect(decide(state, "a", { ...expiry, generation: 0 })).toMatchObject({
			kind: "rejected",
		});
		expect(decide(state, "a", expiry)).toEqual({
			kind: "accepted",
			events: [{ kind: "auctionOpened", permit: "P01", reason: "expired" }],
		});
		const auction = act(state, "a", expiry);
		expect(auction.timerGeneration).toBe(2);
		expect(decide(auction, "a", expiry)).toMatchObject({ kind: "rejected" });
		expect(
			decide(auction, "a", { kind: "buyPermit", generation: 1 }),
		).toMatchObject({ kind: "rejected" });
	});
});

describe("auction", () => {
	it("validates the full bid, reserves only the current high bid and settles atomically", () => {
		let state = openAuction();
		const generation = state.timerGeneration;
		for (const amount of [-1, 0, 9, 10.5, 81, Number.POSITIVE_INFINITY]) {
			expect(
				decide(state, "a", { kind: "bid", generation, amount }),
			).toMatchObject({ kind: "rejected" });
		}
		state = act(state, "a", { kind: "bid", generation, amount: 10 });
		expect(state.bidReservation).toEqual({ bidder: "a", amount: 10 });
		expect(state.timerGeneration).toBe(generation + 1);
		expect(buyerCash(state)).toBe(80);
		expect(
			decide(state, "b", {
				kind: "bid",
				generation: state.timerGeneration,
				amount: 14,
			}),
		).toMatchObject({ kind: "rejected" });
		state = act(state, "a", {
			kind: "bid",
			generation: state.timerGeneration,
			amount: 80,
		});
		state = act(state, "b", {
			kind: "bid",
			generation: state.timerGeneration,
			amount: 85,
		});
		expect(state.bidReservation).toEqual({ bidder: "b", amount: 85 });
		expect(state.bankFlow).toBe(0);
		expect(buyerCash(state, "b")).toBe(1050);
		expect(permitOwner(state)).toBeNull();
		expect(
			decide(state, "a", { kind: "closeAuction", generation }),
		).toMatchObject({ kind: "rejected" });
		const close = {
			kind: "closeAuction",
			generation: state.timerGeneration,
		} as const;
		expect(decide(state, "a", close)).toEqual({
			kind: "accepted",
			events: [
				{
					kind: "auctionClosed",
					permit: "P01",
					winner: { bidder: "b", amount: 85 },
				},
			],
		});
		const settled = act(state, "a", close);
		expect([
			settled.phase,
			permitOwner(settled),
			buyerCash(settled),
			buyerCash(settled, "b"),
			settled.bankFlow,
		]).toEqual(["finalManagement", "b", 80, 965, 85]);
		expect(settled.bidReservation).toBeNull();
		expect(decide(settled, "a", close)).toMatchObject({ kind: "rejected" });
	});

	it("allows advisory pass and re-entry without changing the clock or closing early", () => {
		const state = openAuction();
		const generation = state.timerGeneration;
		for (const seat of ["a", "b", "c"]) {
			expect(
				auctionLegalActions(state, seat).map((item) => item.action.kind),
			).toEqual(["bid", "passAuction"]);
			expect(act(state, seat, { kind: "passAuction", generation })).toBe(state);
		}
		expect(
			act(state, "b", { kind: "bid", generation, amount: 10 }).bidReservation,
		).toEqual({ bidder: "b", amount: 10 });
		const closed = act(state, "a", { kind: "closeAuction", generation });
		expect([closed.phase, permitOwner(closed), closed.bankFlow]).toEqual([
			"finalManagement",
			null,
			0,
		]);
	});

	it("hides bidding from eliminated seats and disables unaffordable minimums", () => {
		const auction = openPurchase(9);
		const state = {
			...auction,
			players: auction.players.map((player) =>
				player.id === "b" ? { ...player, eliminated: true } : player,
			),
		};
		const generation = state.timerGeneration;
		expect(auctionLegalActions(state, "a")[0]?.disabledReason).toBe(
			"Insufficient cash",
		);
		expect(auctionLegalActions(state, "b")).toEqual([]);
		expect(
			decide(state, "b", { kind: "bid", generation, amount: 10 }),
		).toMatchObject({ kind: "rejected", reason: "wrongActor" });
	});

	it("rejects malformed action payloads without numeric coercion", () => {
		expect(
			parseAuctionAction({ kind: "bid", generation: 2, amount: 10 }),
		).toEqual({ kind: "bid", generation: 2, amount: 10 });
		for (const input of [
			{ kind: "bid", generation: 2, amount: -10 },
			{ kind: "bid", generation: 2, amount: "10" },
			{ kind: "bid", generation: 2, amount: 10.5 },
			{ kind: "bid", amount: 10 },
			{ kind: "buyPermit", generation: -1 },
			{ kind: "buyPermit", generation: 2, price: 1 },
			{ kind: "closeAuction", generation: 2, elapsedMs: 20_000 },
		])
			expect(parseAuctionAction(input)).toBeNull();
	});
});
