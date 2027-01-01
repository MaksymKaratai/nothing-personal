import type { DeckId, DeckState } from "./state";

export type DeckEvent =
	| Readonly<{ kind: "deckReshuffled"; deck: DeckId; order: readonly string[] }>
	| Readonly<{ kind: "cardRevealed"; deck: DeckId; card: string; tile: number }>
	| Readonly<{ kind: "cardDiscarded"; deck: DeckId; card: string }>;

export function isPermutation(
	actual: readonly string[],
	expected: readonly string[],
): boolean {
	const values = new Set(actual);
	return (
		actual.length === expected.length &&
		values.size === expected.length &&
		expected.every((value) => values.delete(value))
	);
}

export function applyDeckEvent(deck: DeckState, event: DeckEvent): DeckState {
	switch (event.kind) {
		case "deckReshuffled":
			if (
				deck.draw.length ||
				deck.inFlight !== null ||
				!deck.discard.length ||
				!isPermutation(event.order, deck.discard)
			) {
				throw new Error(`Invalid reshuffle for the ${event.deck} deck`);
			}
			return { draw: [...event.order], discard: [], inFlight: null };
		case "cardRevealed":
			if (deck.inFlight !== null || deck.draw[0] !== event.card) {
				throw new Error(
					`Cannot reveal card ${event.card} from the ${event.deck} deck`,
				);
			}
			return { ...deck, draw: deck.draw.slice(1), inFlight: event.card };
		case "cardDiscarded":
			if (deck.inFlight !== event.card) {
				throw new Error(`Card ${event.card} is not in flight`);
			}
			return {
				...deck,
				discard: [...deck.discard, event.card],
				inFlight: null,
			};
	}
}
