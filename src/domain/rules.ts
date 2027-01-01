import type { DeckId, GameState, SeatId } from "./state";

export type Action = Readonly<{ kind: string }>;
export type GameEvent = Readonly<{ kind: string }>;

export type Intent<A extends Action> = Readonly<{
	room: string;
	actor: SeatId;
	id: string;
	expectedRevision: number;
	action: A;
}>;

export type Outcome =
	| Readonly<{ kind: "d20"; value: number }>
	| Readonly<{ kind: "deckShuffle"; deck: DeckId; order: readonly string[] }>;

export type RejectionReason =
	| "invalidEnvelope"
	| "invalidAction"
	| "incompatibleProtocol"
	| "staleHostEpoch"
	| "unauthenticated"
	| "wrongRoom"
	| "wrongActor"
	| "intentIdConflict"
	| "sessionClosed"
	| "staleRevision"
	| "invalidOutcome"
	| "illegalAction";

export type Rejection = Readonly<{ kind: "rejected"; reason: RejectionReason }>;

export type Decision<E extends GameEvent> =
	Rejection | Readonly<{ kind: "accepted"; events: readonly [E, ...E[]] }>;

export type LegalAction<A extends Action> = Readonly<{
	action: A;
	disabledReason: string | null;
}>;

export type ActionTimer<A extends Action> = Readonly<{
	actor: SeatId;
	generation: number;
	durationMs: number;
	expiration: A;
}>;

export interface GameRules<A extends Action, E extends GameEvent> {
	parseAction(value: unknown): A | null;
	decide(
		state: GameState,
		intent: Intent<A>,
		suppliedOutcomes: readonly Outcome[],
	): Decision<E>;
	apply(state: GameState, event: E): GameState;
	legalActions(state: GameState, viewer: SeatId): readonly LegalAction<A>[];
	timer?: Readonly<{
		forState(state: GameState): ActionTimer<A> | null;
		isExpiration(action: A): boolean;
	}>;
}
