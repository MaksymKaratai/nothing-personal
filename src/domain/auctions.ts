import { type Content, content } from "../content";
import { bankAccount, playerAccount, transferCredits } from "./economy";
import type { Action, Decision, GameEvent, Intent, LegalAction } from "./rules";
import type { Bid, GameState, SeatId } from "./state";

type TimedAction<Kind extends string> = Readonly<{
	kind: Kind;
	generation: number;
}>;

export type AuctionAction =
	| TimedAction<"buyPermit">
	| TimedAction<"declinePurchase">
	| TimedAction<"expirePurchase">
	| TimedAction<"passAuction">
	| TimedAction<"closeAuction">
	| (TimedAction<"bid"> & Readonly<{ amount: number }>);

export type AuctionEvent =
	| Readonly<{ kind: "purchaseOpened"; seat: SeatId; permit: string }>
	| Readonly<{
			kind: "permitPurchased";
			seat: SeatId;
			permit: string;
			price: number;
	  }>
	| Readonly<{
			kind: "auctionOpened";
			permit: string;
			reason: "declined" | "unaffordable" | "expired";
	  }>
	| Readonly<{ kind: "bidAccepted"; bid: Bid }>
	| Readonly<{ kind: "auctionPassed"; seat: SeatId }>
	| Readonly<{ kind: "auctionClosed"; permit: string; winner: Bid | null }>;

type AuctionContent = Pick<Content, "config" | "permits">;

const illegalAction = { kind: "rejected", reason: "illegalAction" } as const;
const wrongActor = { kind: "rejected", reason: "wrongActor" } as const;

export function isAuctionAction(action: Action): action is AuctionAction {
	switch (action.kind) {
		case "buyPermit":
		case "declinePurchase":
		case "expirePurchase":
		case "bid":
		case "passAuction":
		case "closeAuction":
			return true;
		default:
			return false;
	}
}

export function isAuctionEvent(event: GameEvent): event is AuctionEvent {
	switch (event.kind) {
		case "purchaseOpened":
		case "permitPurchased":
		case "auctionOpened":
		case "bidAccepted":
		case "auctionPassed":
		case "auctionClosed":
			return true;
		default:
			return false;
	}
}

export function parseAuctionAction(value: unknown): AuctionAction | null {
	if (
		typeof value !== "object" ||
		value === null ||
		!("kind" in value) ||
		!Object.hasOwn(value, "kind") ||
		!("generation" in value) ||
		!Object.hasOwn(value, "generation") ||
		typeof value.generation !== "number" ||
		!Number.isSafeInteger(value.generation) ||
		value.generation < 0
	)
		return null;

	const { generation, kind } = value;
	if (kind === "bid") {
		return "amount" in value &&
			Object.hasOwn(value, "amount") &&
			typeof value.amount === "number" &&
			Number.isSafeInteger(value.amount) &&
			value.amount >= 0 &&
			Object.keys(value).length === 3
			? { kind, generation, amount: value.amount }
			: null;
	}
	if (Object.keys(value).length !== 2) return null;
	switch (kind) {
		case "buyPermit":
		case "declinePurchase":
		case "expirePurchase":
		case "passAuction":
		case "closeAuction":
			return { kind, generation };
		default:
			return null;
	}
}

type AcquisitionState = Pick<
	GameState,
	"phase" | "activeSeat" | "players" | "permits" | "pendingPermit"
>;

function unownedArrival(state: AcquisitionState) {
	const pending = state.pendingPermit;
	if (pending?.kind !== "purchase" || pending.seat !== state.activeSeat)
		return null;
	const permit = state.permits.find(({ id }) => id === pending.permit);
	return permit?.owner === null && !permit.pledged ? pending : null;
}

export function quotePurchase(
	state: AcquisitionState,
	gameContent: AuctionContent = content,
) {
	if (state.phase !== "purchase") return null;
	const pending = unownedArrival(state);
	if (!pending) return null;
	const buyer = state.players.find(({ id }) => id === pending.seat);
	const definition = gameContent.permits.find(
		({ id }) => id === pending.permit,
	);
	if (!buyer || buyer.eliminated || !definition) return null;
	return {
		seat: buyer.id,
		permit: definition.id,
		price: definition.price,
		cashAfter: buyer.cash - definition.price,
	};
}

export function resolvePurchaseArrival(
	state: GameState,
	gameContent: AuctionContent = content,
): Extract<AuctionEvent, { kind: "purchaseOpened" | "auctionOpened" }> {
	const quote = quotePurchase(state, gameContent);
	if (!quote) throw new Error("Missing unowned permit on purchase arrival");
	return quote.cashAfter < 0
		? { kind: "auctionOpened", permit: quote.permit, reason: "unaffordable" }
		: { kind: "purchaseOpened", seat: quote.seat, permit: quote.permit };
}

export function quoteBid(
	state: AcquisitionState & Pick<GameState, "bidReservation">,
	seat: SeatId,
	gameContent: AuctionContent = content,
) {
	if (state.phase !== "auction" || !unownedArrival(state)) return null;
	const player = state.players.find(({ id }) => id === seat);
	if (!player || player.eliminated) return null;
	const currentBid = state.bidReservation;
	const { auctionStart, auctionIncrement } = gameContent.config;
	return {
		minimumBid: currentBid
			? currentBid.amount + auctionIncrement
			: auctionStart,
		availableCash: player.cash,
	};
}

export function auctionLegalActions(
	state: GameState,
	viewer: SeatId,
	gameContent: AuctionContent = content,
): readonly LegalAction<AuctionAction>[] {
	const generation = state.timerGeneration;
	const purchase = quotePurchase(state, gameContent);
	if (purchase?.seat === viewer) {
		return [
			{
				action: { kind: "buyPermit", generation },
				disabledReason: purchase.cashAfter < 0 ? "Insufficient cash" : null,
			},
			{ action: { kind: "declinePurchase", generation }, disabledReason: null },
		];
	}
	const bid = quoteBid(state, viewer, gameContent);
	return bid
		? [
				{
					action: { kind: "bid", generation, amount: bid.minimumBid },
					disabledReason:
						bid.availableCash < bid.minimumBid ? "Insufficient cash" : null,
				},
				{ action: { kind: "passAuction", generation }, disabledReason: null },
			]
		: [];
}

export function decideAuction(
	state: GameState,
	{ action, actor }: Intent<AuctionAction>,
	gameContent: AuctionContent = content,
): Decision<AuctionEvent> {
	if (action.generation !== state.timerGeneration) return illegalAction;
	const pending = unownedArrival(state);
	if (!pending) return illegalAction;
	const player = state.players.find(({ id }) => id === actor);
	if (!player || player.eliminated) return wrongActor;

	switch (action.kind) {
		case "buyPermit":
		case "declinePurchase":
		case "expirePurchase": {
			if (state.phase !== "purchase") return illegalAction;
			if (actor !== pending.seat) return wrongActor;
			if (action.kind === "buyPermit") {
				const quote = quotePurchase(state, gameContent);
				return quote && quote.cashAfter >= 0
					? {
							kind: "accepted",
							events: [
								{
									kind: "permitPurchased",
									seat: actor,
									permit: pending.permit,
									price: quote.price,
								},
							],
						}
					: illegalAction;
			}
			return {
				kind: "accepted",
				events: [
					{
						kind: "auctionOpened",
						permit: pending.permit,
						reason: action.kind === "declinePurchase" ? "declined" : "expired",
					},
				],
			};
		}
		case "bid": {
			const quote = quoteBid(state, actor, gameContent);
			if (
				!quote ||
				!Number.isSafeInteger(action.amount) ||
				action.amount < quote.minimumBid ||
				action.amount > quote.availableCash
			)
				return illegalAction;
			return {
				kind: "accepted",
				events: [
					{
						kind: "bidAccepted",
						bid: { bidder: actor, amount: action.amount },
					},
				],
			};
		}
		case "passAuction":
			if (state.phase !== "auction") return illegalAction;
			return {
				kind: "accepted",
				events: [{ kind: "auctionPassed", seat: actor }],
			};
		case "closeAuction":
			if (state.phase !== "auction") return illegalAction;
			if (actor !== pending.seat) return wrongActor;
			return {
				kind: "accepted",
				events: [
					{
						kind: "auctionClosed",
						permit: pending.permit,
						winner: state.bidReservation,
					},
				],
			};
	}
}

function finishAcquisition(
	state: GameState,
	permitId: string,
	buyer: Bid | null,
): GameState {
	const paid = buyer
		? transferCredits(
				state,
				playerAccount(buyer.bidder),
				bankAccount,
				buyer.amount,
			)
		: state;
	return {
		...paid,
		phase: "finalManagement",
		pendingPermit: null,
		bidReservation: null,
		permits: buyer
			? paid.permits.map((permit) =>
					permit.id === permitId ? { ...permit, owner: buyer.bidder } : permit,
				)
			: paid.permits,
	};
}

export function applyAuctionEvent(
	state: GameState,
	event: AuctionEvent,
): GameState {
	switch (event.kind) {
		case "purchaseOpened":
			return {
				...state,
				phase: "purchase",
				timerGeneration: state.timerGeneration + 1,
			};
		case "auctionOpened":
			return {
				...state,
				phase: "auction",
				bidReservation: null,
				timerGeneration: state.timerGeneration + 1,
			};
		case "permitPurchased":
			return finishAcquisition(state, event.permit, {
				bidder: event.seat,
				amount: event.price,
			});
		case "bidAccepted":
			return {
				...state,
				bidReservation: event.bid,
				timerGeneration: state.timerGeneration + 1,
			};
		case "auctionPassed":
			return state;
		case "auctionClosed":
			return finishAcquisition(state, event.permit, event.winner);
	}
}
