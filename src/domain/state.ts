import { content, type Settings } from "../content";

export type SeatId = string;
export type DeckId = "city" | "market";

export type Seat = Readonly<{
	id: SeatId;
	name: string;
	marker: string;
}>;

export type InitialGame = Readonly<{
	room: string;
	settings: Readonly<Settings>;
	seats: readonly Seat[];
	turnOrder: readonly SeatId[];
	deckOrder: Readonly<Record<DeckId, readonly string[]>>;
}>;

export type PlayerState = Seat &
	Readonly<{
		cash: number;
		position: number;
		inspectionHold: boolean;
		eliminated: boolean;
	}>;

export type PermitState = Readonly<{
	id: string;
	owner: SeatId | null;
	stage: 0 | 1 | 2 | 3;
	pledged: boolean;
}>;

export type DeckState = Readonly<{
	draw: readonly string[];
	discard: readonly string[];
	inFlight: string | null;
}>;

export type Phase =
	| "inspection"
	| "initialManagement"
	| "arrival"
	| "permitArrival"
	| "purchase"
	| "auction"
	| "debt"
	| "finalManagement"
	| "finished";

export type Continuation = Readonly<{
	nextPhase: "initialManagement" | "finalManagement";
	discardCard: DeckId | null;
}>;

export type CreditAccount =
	Readonly<{ kind: "bank" }> | Readonly<{ kind: "player"; seat: SeatId }>;

export type Obligation = Readonly<{
	payer: SeatId;
	creditor: CreditAccount;
	amount: number;
	continuation: Continuation;
}>;

type PermitArrival = Readonly<{
	seat: SeatId;
	permit: string;
	tile: number;
	roll: number;
}>;

export type PendingPermit = PermitArrival &
	(Readonly<{ kind: "purchase" }> | Readonly<{ kind: "rent"; owner: SeatId }>);

export type TradeSide = Readonly<{
	seat: SeatId;
	credits: number;
	permits: readonly string[];
}>;

export type Offer = Readonly<{
	id: string;
	revision: number;
	initiator: SeatId;
	from: TradeSide;
	to: TradeSide;
}>;

export type Bid = Readonly<{ bidder: SeatId; amount: number }>;

export type MatchResult = Readonly<{
	winners: readonly SeatId[];
	rankings: readonly Readonly<{
		seat: SeatId;
		rank: number;
		netWorth: number;
		cash: number;
		activeBusinesses: number;
		eliminated: boolean;
	}>[];
}>;

export type GameState = Readonly<{
	room: string;
	revision: number;
	settings: Readonly<Settings>;
	turnOrder: readonly SeatId[];
	players: readonly PlayerState[];
	bankFlow: number;
	permits: readonly PermitState[];
	round: number;
	activeSeat: SeatId;
	phase: Phase;
	roll: number | null;
	visitedEvents: readonly number[];
	decks: Readonly<Record<DeckId, DeckState>>;
	pendingPermit: PendingPermit | null;
	obligation: Obligation | null;
	offer: Offer | null;
	bidReservation: Bid | null;
	timerGeneration: number;
	result: MatchResult | null;
}>;

export function initialState(genesis: InitialGame): GameState {
	const activeSeat = genesis.turnOrder[0];
	if (activeSeat === undefined) {
		throw new Error("Genesis must include a first seat in turn order");
	}

	return {
		room: genesis.room,
		revision: 0,
		settings: Object.freeze({ ...genesis.settings }),
		turnOrder: [...genesis.turnOrder],
		players: genesis.seats.map((seat) => ({
			...seat,
			cash: content.config.startingCash,
			position: 0,
			inspectionHold: false,
			eliminated: false,
		})),
		bankFlow: 0,
		permits: content.permits.map(({ id }) => ({
			id,
			owner: null,
			stage: 0,
			pledged: false,
		})),
		round: 1,
		activeSeat,
		phase: "initialManagement",
		roll: null,
		visitedEvents: [],
		decks: {
			city: { draw: [...genesis.deckOrder.city], discard: [], inFlight: null },
			market: {
				draw: [...genesis.deckOrder.market],
				discard: [],
				inFlight: null,
			},
		},
		pendingPermit: null,
		obligation: null,
		offer: null,
		bidReservation: null,
		timerGeneration: 0,
		result: null,
	};
}
