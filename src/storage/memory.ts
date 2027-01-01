import type { Genesis } from "../application/genesis";
import type { Entry, GameStore, SavedGame } from "../application/store";
import type { Action, GameEvent } from "../domain/rules";

export class MemoryGameStore<A extends Action, E extends GameEvent>
	implements GameStore<A, E>
{
	#rooms = new Map<string, { genesis: Genesis; entries: Entry<A, E>[] }>();

	async create(genesis: Genesis): Promise<void> {
		if (this.#rooms.has(genesis.room)) {
			throw new Error("Genesis already exists for this room");
		}
		this.#rooms.set(genesis.room, {
			genesis: structuredClone(genesis),
			entries: [],
		});
	}

	async load(room: string): Promise<SavedGame<A, E> | null> {
		return structuredClone(this.#rooms.get(room) ?? null);
	}

	async append(
		room: string,
		expectedLastIndex: number,
		entry: Entry<A, E>,
	): Promise<void> {
		const saved = this.#rooms.get(room);
		if (!saved || entry.intent.room !== room) {
			throw new Error("Entry must belong to a saved room");
		}
		const lastIndex = saved.entries.at(-1)?.index ?? 0;
		if (
			lastIndex !== expectedLastIndex ||
			!Number.isSafeInteger(entry.index) ||
			entry.index <= lastIndex
		) {
			throw new Error("Entry does not extend the committed log");
		}
		saved.entries.push(structuredClone(entry));
	}
}
