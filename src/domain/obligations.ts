import { playerAccount, transferCredits } from "./economy";
import type { CreditAccount, GameState, Obligation, SeatId } from "./state";
import type { TurnEvent } from "./turn";

export type BankruptcyAction = Readonly<{
	kind: "declareBankruptcy";
	confirmed: true;
}>;

export type ObligationEvent =
	| Readonly<{ kind: "obligationSettled"; obligation: Obligation }>
	| Readonly<{
			kind: "playerEliminated";
			payer: SeatId;
			creditor: CreditAccount;
			paid: number;
			forgiven: number;
	  }>;

export function parseBankruptcyAction(value: unknown): BankruptcyAction | null {
	return typeof value === "object" &&
		value !== null &&
		Object.keys(value).length === 2 &&
		Object.hasOwn(value, "kind") &&
		"kind" in value &&
		value.kind === "declareBankruptcy" &&
		Object.hasOwn(value, "confirmed") &&
		"confirmed" in value &&
		value.confirmed === true
		? { kind: "declareBankruptcy", confirmed: true }
		: null;
}

type DiscardEvent = Extract<TurnEvent, { kind: "cardDiscarded" }>;

function pendingDiscard(
	state: GameState,
	obligation: Obligation,
): [] | [DiscardEvent] {
	const deck = obligation.continuation.discardCard;
	if (deck === null) return [];
	const card = state.decks[deck].inFlight;
	if (card === null) throw new Error(`Missing debt card in the ${deck} deck`);
	return [{ kind: "cardDiscarded", deck, card }];
}

export function settlementEvents(
	state: GameState,
	obligation: Obligation,
): [ObligationEvent | TurnEvent, ...(ObligationEvent | TurnEvent)[]] {
	const player = state.players.find(({ id }) => id === obligation.payer);
	if (!player || player.eliminated) throw new Error("Missing solvent debtor");
	if (player.cash < obligation.amount)
		return [{ kind: "obligationOpened", obligation }];
	return [
		{ kind: "obligationSettled", obligation },
		...pendingDiscard(state, obligation),
		{ kind: "managementOpened", phase: obligation.continuation.nextPhase },
	];
}

export function bankruptcyEvents(
	state: GameState,
	seat: SeatId,
): [ObligationEvent, ...DiscardEvent[]] | null {
	const debt = state.obligation;
	if (
		state.phase !== "debt" ||
		state.activeSeat !== seat ||
		debt?.payer !== seat
	)
		return null;
	const player = state.players.find(({ id }) => id === seat);
	if (!player || player.eliminated || player.cash >= debt.amount) return null;
	return [
		{
			kind: "playerEliminated",
			payer: seat,
			creditor: debt.creditor,
			paid: player.cash,
			forgiven: debt.amount - player.cash,
		},
		...pendingDiscard(state, debt),
	];
}

export function applyObligationEvent(
	state: GameState,
	event: ObligationEvent,
): GameState {
	if (event.kind === "obligationSettled") {
		const { payer, creditor, amount } = event.obligation;
		return {
			...transferCredits(state, playerAccount(payer), creditor, amount),
			obligation: null,
		};
	}
	const settled = transferCredits(
		state,
		playerAccount(event.payer),
		event.creditor,
		event.paid,
	);
	return {
		...settled,
		players: settled.players.map((player) =>
			player.id === event.payer
				? { ...player, eliminated: true, inspectionHold: false }
				: player,
		),
		permits: settled.permits.map((permit) =>
			permit.owner === event.payer
				? { ...permit, owner: null, pledged: false, stage: 0 }
				: permit,
		),
		pendingPermit: null,
		obligation: null,
		offer: null,
		bidReservation: null,
	};
}
