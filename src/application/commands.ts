import { z } from "zod";
import type {
	Action,
	Decision,
	GameEvent,
	GameRules,
	Intent,
	Outcome,
	Rejection,
} from "../domain/rules";
import type { GameState } from "../domain/state";

export const intentSchema = z.strictObject({
	room: z.string().min(1),
	actor: z.string().min(1),
	id: z.string().min(1),
	expectedRevision: z.number().int().nonnegative(),
	action: z.unknown(),
});

const outcomeSchema = z.discriminatedUnion("kind", [
	z.strictObject({
		kind: z.literal("d20"),
		value: z.number().int().min(1).max(20),
	}),
	z.strictObject({
		kind: z.literal("deckShuffle"),
		deck: z.enum(["city", "market"]),
		order: z.array(z.string().min(1)),
	}),
]);
export const outcomesSchema = z.array(outcomeSchema);

export function intentKey(
	intent: Pick<Intent<Action>, "room" | "actor" | "id">,
): string {
	return JSON.stringify([intent.room, intent.actor, intent.id]);
}

export function checkIntent(
	state: GameState,
	intent: Intent<Action>,
): Rejection | null {
	if (intent.room !== state.room) {
		return { kind: "rejected", reason: "wrongRoom" };
	}
	if (!state.players.some(({ id }) => id === intent.actor)) {
		return { kind: "rejected", reason: "wrongActor" };
	}
	if (intent.expectedRevision !== state.revision) {
		return { kind: "rejected", reason: "staleRevision" };
	}
	return null;
}

export function decide<A extends Action, E extends GameEvent>(
	rules: GameRules<A, E>,
	state: GameState,
	intent: Intent<A>,
	suppliedOutcomes: readonly Outcome[],
): Decision<E> {
	const rejection = checkIntent(state, intent);
	if (rejection) {
		return rejection;
	}
	if (!outcomesSchema.safeParse(suppliedOutcomes).success) {
		return { kind: "rejected", reason: "invalidOutcome" };
	}
	return rules.decide(state, intent, suppliedOutcomes);
}
