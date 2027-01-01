import type {
	Action,
	GameEvent,
	GameRules,
	RejectionReason,
} from "../domain/rules";
import { type GameState, initialState } from "../domain/state";
import { decide, intentKey, intentSchema, outcomesSchema } from "./commands";
import { type Genesis, utcTimestampSchema, validateGenesis } from "./genesis";
import type { Entry, SavedGame } from "./store";

export type CommittedState = Readonly<{
	genesis: Genesis;
	game: GameState;
	lastIndex: number;
	lastTerm: number;
	lastGameplayCommitAtUtcMs: number;
}>;

const rejectionPaths: Partial<Record<RejectionReason, string>> = {
	wrongRoom: "$.intent.room",
	wrongActor: "$.intent.actor",
	staleRevision: "$.intent.expectedRevision",
	invalidOutcome: "$.outcomes",
};

export function firstDifference(
	expected: unknown,
	actual: unknown,
	path = "$",
): string | null {
	if (expected === actual) {
		return null;
	}

	if (Array.isArray(expected) && Array.isArray(actual)) {
		const sharedLength = Math.min(expected.length, actual.length);
		for (let index = 0; index < sharedLength; index++) {
			const difference = firstDifference(
				expected[index],
				actual[index],
				`${path}[${index}]`,
			);
			if (difference) {
				return difference;
			}
		}
		return expected.length === actual.length
			? null
			: `${path}[${sharedLength}]`;
	}

	if (isRecord(expected) && isRecord(actual)) {
		const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
		for (const key of [...keys].sort()) {
			const field = `${path}.${key}`;
			if (!Object.hasOwn(expected, key) || !Object.hasOwn(actual, key)) {
				return field;
			}
			const difference = firstDifference(expected[key], actual[key], field);
			if (difference) {
				return difference;
			}
		}
		return null;
	}

	return path;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

export function applyEntry<A extends Action, E extends GameEvent>(
	rules: GameRules<A, E>,
	current: CommittedState,
	entry: Entry<A, E>,
): CommittedState {
	const game = entry.events.reduce(
		(state, event) => rules.apply(state, event),
		current.game,
	);
	return {
		...current,
		game: { ...game, revision: current.game.revision + 1 },
		lastIndex: entry.index,
		lastTerm: entry.term,
		lastGameplayCommitAtUtcMs: entry.committedAtUtcMs,
	};
}

function issuePath(root: string, path: PropertyKey[] = []) {
	return (
		root +
		path
			.map((part) =>
				typeof part === "number" ? `[${part}]` : `.${String(part)}`,
			)
			.join("")
	);
}

export class ReplayError extends Error {
	constructor(index: number, difference: string) {
		super(`Replay diverged at log index ${index}, field ${difference}`);
		this.name = "ReplayError";
	}
}

export async function replay<A extends Action, E extends GameEvent>(
	saved: SavedGame<A, E>,
	rules: GameRules<A, E>,
): Promise<CommittedState> {
	if (!saved || !Array.isArray(saved.entries))
		throw new ReplayError(0, "$.entries");
	const genesis = await validateGenesis(saved.genesis);
	let current: CommittedState = {
		genesis,
		game: initialState(genesis),
		lastIndex: 0,
		lastTerm: 0,
		lastGameplayCommitAtUtcMs: genesis.committedAtUtcMs,
	};

	const receipts = new Set<string>();
	for (const [offset, entry] of saved.entries.entries()) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			throw new ReplayError(current.lastIndex + 1, `$.entries[${offset}]`);
		}
		if (
			!Number.isSafeInteger(entry.index) ||
			entry.index <= current.lastIndex
		) {
			throw new ReplayError(entry.index, "$.index");
		}
		if (
			!Number.isSafeInteger(entry.term) ||
			entry.term < Math.max(1, current.lastTerm)
		) {
			throw new ReplayError(entry.index, "$.term");
		}
		if (!utcTimestampSchema.safeParse(entry.committedAtUtcMs).success) {
			throw new ReplayError(entry.index, "$.committedAtUtcMs");
		}

		const parsed = intentSchema.safeParse(entry.intent);
		if (!parsed.success) {
			throw new ReplayError(
				entry.index,
				issuePath("$.intent", parsed.error.issues[0]?.path),
			);
		}
		const action = rules.parseAction(parsed.data.action);
		if (action === null || firstDifference(action, parsed.data.action)) {
			throw new ReplayError(entry.index, "$.intent.action");
		}
		const key = intentKey(entry.intent);
		if (receipts.has(key)) {
			throw new ReplayError(entry.index, "$.intent.id");
		}

		const decision = decide(
			rules,
			current.game,
			{ ...parsed.data, action },
			entry.outcomes,
		);
		if (decision.kind === "rejected") {
			if (decision.reason === "invalidOutcome") {
				const parsedOutcomes = outcomesSchema.safeParse(entry.outcomes);
				if (!parsedOutcomes.success)
					throw new ReplayError(
						entry.index,
						issuePath("$.outcomes", parsedOutcomes.error.issues[0]?.path),
					);
			}
			throw new ReplayError(
				entry.index,
				rejectionPaths[decision.reason] ?? "$.intent.action",
			);
		}
		const difference = firstDifference(
			decision.events,
			entry.events,
			"$.events",
		);
		if (difference) {
			throw new ReplayError(entry.index, difference);
		}

		current = applyEntry(rules, current, entry);
		receipts.add(key);
	}

	return current;
}

export async function runTrace<A extends Action, E extends GameEvent>(
	saved: SavedGame<A, E>,
	rules: GameRules<A, E>,
	expected: CommittedState,
	print: (line: string) => void,
): Promise<boolean> {
	try {
		const mismatch = firstDifference(
			expected.genesis,
			saved?.genesis,
			"$.genesis",
		);
		if (mismatch) throw new ReplayError(0, mismatch);
		const actual = await replay(saved, rules);
		const difference = firstDifference(expected, actual);
		if (difference) {
			print(`Replay result differs at ${difference}`);
			return false;
		}
		return true;
	} catch (error) {
		if (!(error instanceof ReplayError)) {
			throw error;
		}
		print(error.message);
		return false;
	}
}
