import type {
	Action,
	GameEvent,
	GameRules,
	LegalAction,
} from "../domain/rules";
import type { GameState, Obligation, SeatId } from "../domain/state";

export type GameProjection<A extends Action> = Readonly<
	Omit<GameState, "decks" | "visitedEvents" | "obligation"> & {
		obligation: Omit<Obligation, "continuation"> | null;
		legalActions: readonly LegalAction<A>[];
	}
>;

export function project<A extends Action, E extends GameEvent>(
	rules: GameRules<A, E>,
	state: GameState,
	viewer: SeatId,
): GameProjection<A> {
	const {
		decks: _decks,
		visitedEvents: _visitedEvents,
		obligation,
		...publicState
	} = state;
	return structuredClone({
		...publicState,
		obligation: obligation
			? {
					payer: obligation.payer,
					creditor: obligation.creditor,
					amount: obligation.amount,
				}
			: null,
		legalActions: rules.legalActions(state, viewer),
	});
}
