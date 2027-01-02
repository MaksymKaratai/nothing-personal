import { content } from "../content";
import {
	type EconomyContent,
	isManagementPhase,
	playerAccount,
	portfolio,
	transferCredits,
} from "./economy";
import type { Action, Decision, GameEvent, Intent, LegalAction } from "./rules";
import type {
	GameState,
	Offer,
	PermitState,
	PlayerState,
	SeatId,
	TradeSide,
} from "./state";

type OfferTerms = Readonly<{ from: TradeSide; to: TradeSide }>;
type OfferResponse<Kind extends string> = Readonly<{
	kind: Kind;
	offerId: string;
	offerRevision: number;
}>;

export type TradeAction =
	| (Readonly<{ kind: "proposeTrade" }> & OfferTerms)
	| (OfferResponse<"counterTrade"> & OfferTerms)
	| OfferResponse<"acceptTrade">
	| OfferResponse<"rejectTrade">
	| OfferResponse<"cancelTrade">;

export type TradeEvent =
	| Readonly<{ kind: "tradeProposed"; offer: Offer }>
	| Readonly<{ kind: "tradeCountered"; offer: Offer }>
	| Readonly<{ kind: "tradeAccepted"; offer: Offer }>
	| OfferResponse<"tradeRejected">
	| OfferResponse<"tradeCancelled">;

const illegalAction = { kind: "rejected", reason: "illegalAction" } as const;
const wrongActor = { kind: "rejected", reason: "wrongActor" } as const;
const staleRevision = { kind: "rejected", reason: "staleRevision" } as const;

export function isTradeAction(action: Action): action is TradeAction {
	switch (action.kind) {
		case "proposeTrade":
		case "counterTrade":
		case "acceptTrade":
		case "rejectTrade":
		case "cancelTrade":
			return true;
		default:
			return false;
	}
}

export function isTradeEvent(event: GameEvent): event is TradeEvent {
	switch (event.kind) {
		case "tradeProposed":
		case "tradeCountered":
		case "tradeAccepted":
		case "tradeRejected":
		case "tradeCancelled":
			return true;
		default:
			return false;
	}
}

function parseSide(value: unknown): TradeSide | null {
	if (
		typeof value !== "object" ||
		value === null ||
		Object.keys(value).length !== 3 ||
		!("seat" in value) ||
		!Object.hasOwn(value, "seat") ||
		typeof value.seat !== "string" ||
		value.seat.length === 0 ||
		!("credits" in value) ||
		!Object.hasOwn(value, "credits") ||
		typeof value.credits !== "number" ||
		!Number.isSafeInteger(value.credits) ||
		value.credits < 0 ||
		!("permits" in value) ||
		!Object.hasOwn(value, "permits") ||
		!Array.isArray(value.permits)
	)
		return null;
	const permits: unknown[] = [...value.permits];
	if (
		!permits.every(
			(id): id is string => typeof id === "string" && id.length > 0,
		)
	)
		return null;
	return { seat: value.seat, credits: value.credits, permits };
}

function parseTerms(value: object): OfferTerms | null {
	if (
		!("from" in value) ||
		!Object.hasOwn(value, "from") ||
		!("to" in value) ||
		!Object.hasOwn(value, "to")
	)
		return null;
	const from = parseSide(value.from);
	const to = parseSide(value.to);
	return from && to ? { from, to } : null;
}

export function parseTradeAction(value: unknown): TradeAction | null {
	if (
		typeof value !== "object" ||
		value === null ||
		!("kind" in value) ||
		!Object.hasOwn(value, "kind")
	)
		return null;
	const { kind } = value;
	if (kind === "proposeTrade") {
		const terms = parseTerms(value);
		return terms && Object.keys(value).length === 3 ? { kind, ...terms } : null;
	}
	if (
		!("offerId" in value) ||
		!Object.hasOwn(value, "offerId") ||
		typeof value.offerId !== "string" ||
		value.offerId.length === 0 ||
		!("offerRevision" in value) ||
		!Object.hasOwn(value, "offerRevision") ||
		typeof value.offerRevision !== "number" ||
		!Number.isSafeInteger(value.offerRevision) ||
		value.offerRevision < 0
	)
		return null;
	const { offerId, offerRevision } = value;
	if (kind === "counterTrade") {
		const terms = parseTerms(value);
		return terms && Object.keys(value).length === 5
			? { kind, offerId, offerRevision, ...terms }
			: null;
	}
	if (Object.keys(value).length !== 3) return null;
	switch (kind) {
		case "acceptTrade":
		case "rejectTrade":
		case "cancelTrade":
			return { kind, offerId, offerRevision };
		default:
			return null;
	}
}

function canTransfer(permit: PermitState, seat: SeatId): boolean {
	return permit.owner === seat && permit.stage === 0 && !permit.pledged;
}

type TradeState = Pick<GameState, "players" | "permits" | "bankFlow" | "offer">;

function tradeError(
	state: TradeState,
	{ from, to }: OfferTerms,
): string | null {
	if (from.seat === to.seat) return "Choose a different player";
	const uniquePermits = new Set([...from.permits, ...to.permits]);
	if (uniquePermits.size !== from.permits.length + to.permits.length)
		return "A permit can only be offered once";
	for (const side of [from, to]) {
		const player = state.players.find(({ id }) => id === side.seat);
		if (!player || player.eliminated) return "Both players must be solvent";
		if (!Number.isSafeInteger(side.credits) || side.credits < 0)
			return "Use nonnegative whole credits";
		if (side.credits > player.cash) return "Insufficient cash";
		if (
			!side.permits.every((id) =>
				state.permits.some(
					(permit) => permit.id === id && canTransfer(permit, side.seat),
				),
			)
		)
			return "Only owned, unpledged stage-zero permits can be traded";
	}
	if (from.credits === 0 && to.credits === 0 && uniquePermits.size === 0)
		return "Offer credits or permits";
	return null;
}

function exchange<State extends TradeState>(
	state: State,
	{ from, to }: OfferTerms,
): State {
	const net = from.credits - to.credits;
	const fromAccount = playerAccount(from.seat);
	const toAccount = playerAccount(to.seat);
	const paid =
		net < 0
			? transferCredits(state, toAccount, fromAccount, -net)
			: transferCredits(state, fromAccount, toAccount, net);
	return {
		...paid,
		offer: null,
		permits: state.permits.map((permit) => {
			if (from.permits.includes(permit.id))
				return { ...permit, owner: to.seat };
			if (to.permits.includes(permit.id))
				return { ...permit, owner: from.seat };
			return permit;
		}),
	};
}

type TradePreviewSide = Readonly<{
	seat: SeatId;
	cashAfter: number;
	before: ReturnType<typeof portfolio>;
	after: ReturnType<typeof portfolio>;
}>;

export type TradePreview =
	| Readonly<{ valid: false; reason: string }>
	| Readonly<{ valid: true; from: TradePreviewSide; to: TradePreviewSide }>;

export function previewTrade(
	state: TradeState,
	terms: OfferTerms,
	gameContent: EconomyContent = content,
): TradePreview {
	const reason = tradeError(state, terms);
	if (reason) return { valid: false, reason };
	const next = exchange(state, terms);
	function summarize(seat: SeatId): TradePreviewSide {
		const player = next.players.find(({ id }) => id === seat);
		if (!player) throw new Error(`Missing trade participant ${seat}`);
		return {
			seat,
			cashAfter: player.cash,
			before: portfolio(state, seat, gameContent),
			after: portfolio(next, seat, gameContent),
		};
	}
	return {
		valid: true,
		from: summarize(terms.from.seat),
		to: summarize(terms.to.seat),
	};
}

function copySide(side: TradeSide): TradeSide {
	return { ...side, permits: [...side.permits] };
}

function offerResponse(offer: Offer) {
	return { offerId: offer.id, offerRevision: offer.revision };
}

export function decideTrade(
	state: GameState,
	{ action, actor, id }: Intent<TradeAction>,
): Decision<TradeEvent> {
	if (!isManagementPhase(state.phase)) return illegalAction;
	const player = state.players.find(({ id }) => id === actor);
	if (!player || player.eliminated) return wrongActor;
	const current = state.offer;
	if (action.kind === "proposeTrade") {
		if (actor !== state.activeSeat || action.from.seat !== actor)
			return wrongActor;
		if (current || tradeError(state, action)) return illegalAction;
		return {
			kind: "accepted",
			events: [
				{
					kind: "tradeProposed",
					offer: {
						id: JSON.stringify([actor, id]),
						revision: 0,
						initiator: actor,
						from: copySide(action.from),
						to: copySide(action.to),
					},
				},
			],
		};
	}
	if (!current) return illegalAction;
	if (
		action.offerId !== current.id ||
		action.offerRevision !== current.revision
	)
		return staleRevision;
	if (action.kind === "cancelTrade") {
		return actor === current.initiator
			? {
					kind: "accepted",
					events: [{ kind: "tradeCancelled", ...offerResponse(current) }],
				}
			: wrongActor;
	}
	if (actor !== current.to.seat) return wrongActor;
	switch (action.kind) {
		case "counterTrade":
			if (
				action.from.seat !== current.to.seat ||
				action.to.seat !== current.from.seat ||
				tradeError(state, action)
			)
				return illegalAction;
			return {
				kind: "accepted",
				events: [
					{
						kind: "tradeCountered",
						offer: {
							...current,
							revision: current.revision + 1,
							from: copySide(action.from),
							to: copySide(action.to),
						},
					},
				],
			};
		case "acceptTrade":
			return tradeError(state, current)
				? illegalAction
				: {
						kind: "accepted",
						events: [{ kind: "tradeAccepted", offer: current }],
					};
		case "rejectTrade":
			return {
				kind: "accepted",
				events: [{ kind: "tradeRejected", ...offerResponse(current) }],
			};
	}
}

export function applyTradeEvent(
	state: GameState,
	event: TradeEvent,
): GameState {
	switch (event.kind) {
		case "tradeProposed":
		case "tradeCountered":
			return { ...state, offer: event.offer };
		case "tradeAccepted":
			return exchange(state, event.offer);
		case "tradeRejected":
		case "tradeCancelled":
			return { ...state, offer: null };
	}
}

function exampleSide(state: GameState, player: PlayerState): TradeSide {
	if (player.cash > 0) return { seat: player.id, credits: 1, permits: [] };
	const permit = state.permits.find((permit) => canTransfer(permit, player.id));
	return { seat: player.id, credits: 0, permits: permit ? [permit.id] : [] };
}

export function tradeLegalActions(
	state: GameState,
	viewer: SeatId,
): readonly LegalAction<TradeAction>[] {
	if (!isManagementPhase(state.phase)) return [];
	const player = state.players.find(({ id }) => id === viewer);
	if (!player || player.eliminated) return [];
	const offer = state.offer;
	if (!offer) {
		if (viewer !== state.activeSeat) return [];
		return state.players
			.filter((recipient) => recipient.id !== viewer && !recipient.eliminated)
			.map((recipient) => {
				const from = exampleSide(state, player);
				const to =
					from.credits > 0 || from.permits.length > 0
						? { seat: recipient.id, credits: 0, permits: [] }
						: exampleSide(state, recipient);
				const action = { kind: "proposeTrade", from, to } as const;
				return { action, disabledReason: tradeError(state, action) };
			});
	}
	const response = offerResponse(offer);
	const actions: LegalAction<TradeAction>[] = [];
	if (viewer === offer.initiator)
		actions.push({
			action: { kind: "cancelTrade", ...response },
			disabledReason: null,
		});
	if (viewer === offer.to.seat) {
		const counter = {
			kind: "counterTrade",
			...response,
			from: offer.to,
			to: offer.from,
		} as const;
		actions.push(
			{
				action: { kind: "acceptTrade", ...response },
				disabledReason: tradeError(state, offer),
			},
			{ action: { kind: "rejectTrade", ...response }, disabledReason: null },
			{ action: counter, disabledReason: tradeError(state, counter) },
		);
	}
	return actions;
}
