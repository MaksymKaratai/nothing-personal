import { z } from "zod";
import {
	checkIntent,
	decide,
	intentKey,
	intentSchema,
} from "../application/commands";
import { utcTimestampSchema } from "../application/genesis";
import { type GameProjection, project } from "../application/projection";
import {
	applyEntry,
	type CommittedState,
	firstDifference,
	replay,
} from "../application/replay";
import type { Entry, GameStore } from "../application/store";
import type {
	Action,
	GameEvent,
	GameRules,
	Intent,
	Outcome,
	Rejection,
} from "../domain/rules";
import type { GameState, SeatId } from "../domain/state";

export type IntentEnvelope<A extends Action> = Readonly<{
	protocolVersion: number;
	hostEpoch: number;
	payload: Intent<A>;
}>;

export type IntentReply<A extends Action, E extends GameEvent> =
	Rejection | Entry<A, E>;

const envelopeSchema = z.strictObject({
	protocolVersion: z.number().int().positive(),
	hostEpoch: z.number().int().nonnegative(),
	payload: intentSchema,
});

export interface CommitClock {
	nowUtcMs(): number;
}

export interface OutcomeSource<A extends Action> {
	supply(
		state: GameState,
		intent: Intent<A>,
	): readonly Outcome[] | Promise<readonly Outcome[]>;
}

export type AuthenticatedSeat = Readonly<{ room: string; actor: SeatId }>;

export type SessionOptions<A extends Action, E extends GameEvent> = Readonly<{
	store: GameStore<A, E>;
	rules: GameRules<A, E>;
	clock: CommitClock;
	outcomes: OutcomeSource<A>;
	term: number;
	hostEpoch: number;
	authenticate: (connectionId: string) => AuthenticatedSeat | null;
}>;

export class GameSession<A extends Action, E extends GameEvent> {
	#committed: CommittedState;
	#receipts: Map<string, Entry<A, E>>;
	#proposals = new Map<
		string,
		Pick<Entry<A, E>, "intent" | "outcomes" | "events">
	>();
	#pending = Promise.resolve();

	private constructor(
		private readonly options: SessionOptions<A, E>,
		committed: CommittedState,
		entries: readonly Entry<A, E>[],
	) {
		this.#committed = committed;
		this.#receipts = new Map(
			entries.map((entry) => [intentKey(entry.intent), entry]),
		);
	}

	static async open<A extends Action, E extends GameEvent>(
		room: string,
		options: SessionOptions<A, E>,
	): Promise<GameSession<A, E>> {
		const saved = await options.store.load(room);
		if (!saved || saved.genesis.room !== room) {
			throw new Error(`No saved game for room ${room}`);
		}
		const committed = await replay(saved, options.rules);
		if (
			!Number.isSafeInteger(options.term) ||
			options.term < Math.max(1, committed.lastTerm)
		) {
			throw new Error(
				"Session term must be current or newer than the committed term",
			);
		}
		if (!Number.isSafeInteger(options.hostEpoch) || options.hostEpoch < 0) {
			throw new Error("Session host epoch must be a nonnegative integer");
		}
		return new GameSession(options, committed, saved.entries);
	}

	projection(viewer: SeatId): GameProjection<A> {
		return project(this.options.rules, this.#committed.game, viewer);
	}

	receive(connectionId: string, message: unknown): Promise<IntentReply<A, E>> {
		let frame: unknown;
		try {
			frame = structuredClone(message);
		} catch {
			return Promise.resolve({ kind: "rejected", reason: "invalidEnvelope" });
		}
		const request = this.#pending.then(() =>
			this.#receive(connectionId, frame),
		);
		this.#pending = request.then(
			() => undefined,
			() => undefined,
		);
		return request;
	}

	async #receive(
		connectionId: string,
		message: unknown,
	): Promise<IntentReply<A, E>> {
		const authenticated = this.options.authenticate(connectionId);
		if (!authenticated) {
			return { kind: "rejected", reason: "unauthenticated" };
		}
		const envelope = envelopeSchema.safeParse(message);
		if (!envelope.success) {
			return { kind: "rejected", reason: "invalidEnvelope" };
		}
		const { payload, protocolVersion, hostEpoch } = envelope.data;
		const current = this.#committed;
		if (protocolVersion !== current.genesis.compatibility.protocol) {
			return { kind: "rejected", reason: "incompatibleProtocol" };
		}
		if (hostEpoch !== this.options.hostEpoch) {
			return { kind: "rejected", reason: "staleHostEpoch" };
		}
		if (
			payload.room !== authenticated.room ||
			payload.room !== current.genesis.room
		) {
			return { kind: "rejected", reason: "wrongRoom" };
		}
		if (payload.actor !== authenticated.actor) {
			return { kind: "rejected", reason: "wrongActor" };
		}

		const key = intentKey(payload);
		const receipt = this.#receipts.get(key);
		let proposal = this.#proposals.get(key);
		const previous = receipt ?? proposal;
		if (previous && firstDifference(previous.intent, payload)) {
			return { kind: "rejected", reason: "intentIdConflict" };
		}
		if (receipt) {
			return structuredClone(receipt);
		}
		if (!proposal) {
			const action = this.options.rules.parseAction(payload.action);
			if (action === null || firstDifference(action, payload.action)) {
				return { kind: "rejected", reason: "invalidAction" };
			}
			const intent: Intent<A> = { ...payload, action };
			const rejection = checkIntent(current.game, intent);
			if (rejection) {
				return rejection;
			}

			const outcomes = await this.options.outcomes.supply(current.game, intent);
			const decision = decide(
				this.options.rules,
				current.game,
				intent,
				outcomes,
			);
			if (decision.kind === "rejected") {
				return decision;
			}
			proposal = structuredClone({ intent, outcomes, events: decision.events });
			this.#proposals.set(key, proposal);
		}

		const entry: Entry<A, E> = {
			...proposal,
			index: current.lastIndex + 1,
			term: this.options.term,
			committedAtUtcMs: utcTimestampSchema.parse(this.options.clock.nowUtcMs()),
		};
		const next = applyEntry(this.options.rules, current, entry);
		await this.options.store.append(
			entry.intent.room,
			current.lastIndex,
			entry,
		);
		this.#committed = next;
		this.#receipts.set(key, entry);
		this.#proposals.clear();
		return structuredClone(entry);
	}
}
