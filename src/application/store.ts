import type { Action, GameEvent, Intent, Outcome } from "../domain/rules";
import type { Genesis } from "./genesis";

export type Entry<A extends Action, E extends GameEvent> = Readonly<{
	index: number;
	term: number;
	intent: Intent<A>;
	outcomes: readonly Outcome[];
	events: readonly E[];
	committedAtUtcMs: number;
}>;

export type SavedGame<A extends Action, E extends GameEvent> = Readonly<{
	genesis: Genesis;
	entries: readonly Entry<A, E>[];
}>;

export interface GameStore<A extends Action, E extends GameEvent> {
	create(genesis: Genesis): Promise<void>;
	load(room: string): Promise<SavedGame<A, E> | null>;
	append(
		room: string,
		expectedLastIndex: number,
		entry: Entry<A, E>,
	): Promise<void>;
}
