import { intentKey } from "../application/commands";
import type { Action, Intent, Outcome } from "../domain/rules";
import type { GameState } from "../domain/state";
import type { OutcomeSource } from "./session";

export type ScriptedStep = Readonly<{
	intent: Pick<Intent<Action>, "room" | "actor" | "id">;
	outcomes: readonly Outcome[];
}>;

export class ScriptedOutcomes<A extends Action> implements OutcomeSource<A> {
	#steps = new Map<string, readonly Outcome[]>();

	constructor(steps: readonly ScriptedStep[]) {
		for (const { intent, outcomes } of steps) {
			const key = intentKey(intent);
			if (this.#steps.has(key)) {
				throw new Error("Scripted intents must be unique per room and actor");
			}
			this.#steps.set(key, structuredClone(outcomes));
		}
	}

	supply(_state: GameState, intent: Intent<A>): readonly Outcome[] {
		return structuredClone(this.#steps.get(intentKey(intent)) ?? []);
	}
}
