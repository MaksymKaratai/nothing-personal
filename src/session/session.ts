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
	ActionTimer,
	GameEvent,
	GameRules,
	Intent,
	Outcome,
	Rejection,
} from "../domain/rules";
import type { GameState, SeatId } from "../domain/state";
import {
	type DecisionCheckpoint,
	type DecisionClock,
	monotonicClock,
} from "./decision-clock";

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
	decisionClock?: DecisionClock;
	decisionCheckpoint?: DecisionCheckpoint;
	outcomes: OutcomeSource<A>;
	term: number;
	hostEpoch: number;
	authenticate: (connectionId: string) => AuthenticatedSeat | null;
}>;

const timerIntentPrefix = "@decision-timer/";
const staleRevision = { kind: "rejected", reason: "staleRevision" } as const;
type Proposal<A extends Action, E extends GameEvent> = Pick<
	Entry<A, E>,
	"intent" | "outcomes" | "events"
>;

export class GameSession<A extends Action, E extends GameEvent> {
	#committed: CommittedState;
	#receipts: Map<string, Entry<A, E>>;
	#clock: DecisionClock;
	#timer: (ActionTimer<A> & { deadlineMs: number }) | null = null;
	#cancelTimeout: (() => void) | null = null;
	#closedAtMs: number | null = null;
	#proposals = new Map<string, Proposal<A, E>>();
	#pending = Promise.resolve();
	#listeners = new Set<(entry: Entry<A, E>) => void>();

	private constructor(
		private readonly options: SessionOptions<A, E>,
		committed: CommittedState,
		entries: readonly Entry<A, E>[],
	) {
		this.#committed = committed;
		this.#clock = options.decisionClock ?? monotonicClock;
		this.#receipts = new Map(
			entries.map((entry) => [intentKey(entry.intent), entry]),
		);
		this.#syncTimer(options.decisionCheckpoint);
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

	subscribe(listener: (entry: Entry<A, E>) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	timerRemainingMs(): number | null {
		return this.#timer
			? Math.max(
					0,
					this.#timer.deadlineMs - (this.#closedAtMs ?? this.#clock.nowMs()),
				)
			: null;
	}

	decisionCheckpoint(): DecisionCheckpoint | null {
		const remainingMs = this.timerRemainingMs();
		return this.#timer && remainingMs !== null
			? { generation: this.#timer.generation, remainingMs }
			: null;
	}

	/** Await shutdown before reopening the room on the same store. */
	async close(): Promise<DecisionCheckpoint | null> {
		if (this.#closedAtMs === null) {
			this.#closedAtMs = this.#clock.nowMs();
			this.#cancelTimeout?.();
			this.#cancelTimeout = null;
		}
		await this.#pending;
		return this.decisionCheckpoint();
	}

	receive(connectionId: string, message: unknown): Promise<IntentReply<A, E>> {
		if (this.#closedAtMs !== null)
			return Promise.resolve({ kind: "rejected", reason: "sessionClosed" });
		let frame: unknown;
		try {
			frame = structuredClone(message);
		} catch {
			return Promise.resolve({ kind: "rejected", reason: "invalidEnvelope" });
		}
		return this.#enqueue(() => this.#receive(connectionId, frame));
	}

	#enqueue<T>(work: () => Promise<T>): Promise<T> {
		const request = this.#pending.then(work);
		this.#pending = request.then(
			() => undefined,
			() => undefined,
		);
		return request;
	}

	#syncTimer(checkpoint?: DecisionCheckpoint): void {
		const timer =
			this.options.rules.timer?.forState(this.#committed.game) ?? null;
		if (timer?.generation === this.#timer?.generation) return;
		this.#cancelTimeout?.();
		this.#cancelTimeout = null;
		this.#timer = null;
		if (!timer) return;
		const matches =
			checkpoint?.generation === timer.generation &&
			Number.isFinite(checkpoint.remainingMs) &&
			checkpoint.remainingMs >= 0;
		const remainingMs = matches
			? Math.min(timer.durationMs, checkpoint.remainingMs)
			: timer.durationMs;
		this.#timer = {
			...timer,
			deadlineMs: (this.#closedAtMs ?? this.#clock.nowMs()) + remainingMs,
		};
		this.#scheduleTimeout();
	}

	#scheduleTimeout(retryDelayMs?: number): void {
		const timer = this.#timer;
		if (!timer || this.#closedAtMs !== null) return;
		const delay =
			retryDelayMs ?? Math.max(0, timer.deadlineMs - this.#clock.nowMs());
		this.#cancelTimeout = this.#clock.schedule(delay, () => {
			if (this.#closedAtMs !== null) return;
			void this.#enqueue(async () => {
				if (this.#closedAtMs !== null || this.#timer !== timer) return;
				this.#cancelTimeout = null;
				try {
					await this.#expireDue();
					if (this.#timer === timer) this.#scheduleTimeout();
				} catch {
					if (this.#timer === timer) this.#scheduleTimeout(100);
				}
			});
		});
	}

	#expireDue(): Promise<Entry<A, E>> | undefined {
		const timer = this.#timer;
		if (
			this.#closedAtMs !== null ||
			!timer ||
			this.#clock.nowMs() < timer.deadlineMs
		)
			return;
		const { game } = this.#committed;
		const intent: Intent<A> = {
			room: game.room,
			actor: timer.actor,
			id: `${timerIntentPrefix}${this.options.hostEpoch}/${timer.generation}`,
			expectedRevision: game.revision,
			action: timer.expiration,
		};
		const decision = decide(this.options.rules, game, intent, []);
		if (decision.kind === "rejected")
			throw new Error(`Invalid timeout: ${decision.reason}`);
		return this.#commit(intent, [], decision.events);
	}

	async #receive(
		connectionId: string,
		message: unknown,
	): Promise<IntentReply<A, E>> {
		if (this.#closedAtMs !== null)
			return { kind: "rejected", reason: "sessionClosed" };
		const authenticated = this.options.authenticate(connectionId);
		if (!authenticated) {
			return { kind: "rejected", reason: "unauthenticated" };
		}
		const envelope = envelopeSchema.safeParse(message);
		if (!envelope.success) {
			return { kind: "rejected", reason: "invalidEnvelope" };
		}
		const { payload, protocolVersion, hostEpoch } = envelope.data;
		const { genesis } = this.#committed;
		if (protocolVersion !== genesis.compatibility.protocol) {
			return { kind: "rejected", reason: "incompatibleProtocol" };
		}
		if (hostEpoch !== this.options.hostEpoch) {
			return { kind: "rejected", reason: "staleHostEpoch" };
		}
		if (payload.room !== authenticated.room || payload.room !== genesis.room) {
			return { kind: "rejected", reason: "wrongRoom" };
		}
		if (payload.actor !== authenticated.actor) {
			return { kind: "rejected", reason: "wrongActor" };
		}
		if (this.options.rules.timer && payload.id.startsWith(timerIntentPrefix)) {
			return { kind: "rejected", reason: "invalidAction" };
		}

		const key = intentKey(payload);
		const receipt = this.#receipts.get(key);
		const previous = receipt ?? this.#proposals.get(key);
		if (previous && firstDifference(previous.intent, payload)) {
			return { kind: "rejected", reason: "intentIdConflict" };
		}
		if (receipt) {
			return structuredClone(receipt);
		}
		const action = this.options.rules.parseAction(payload.action);
		if (action === null || firstDifference(action, payload.action)) {
			return { kind: "rejected", reason: "invalidAction" };
		}
		if (this.options.rules.timer?.isExpiration(action)) {
			return { kind: "rejected", reason: "illegalAction" };
		}
		const dueOnArrival = this.#expireDue();
		if (dueOnArrival) {
			await dueOnArrival;
			return staleRevision;
		}
		const intent: Intent<A> = { ...payload, action };
		const rejection = checkIntent(this.#committed.game, intent);
		if (rejection) return rejection;
		let proposal: Proposal<A, E> | Rejection | undefined =
			this.#proposals.get(key);
		if (proposal === undefined) {
			const outcomes = await this.options.outcomes.supply(
				this.#committed.game,
				intent,
			);
			if (this.#closedAtMs !== null)
				return { kind: "rejected", reason: "sessionClosed" };
			const decision = decide(
				this.options.rules,
				this.#committed.game,
				intent,
				outcomes,
			);
			proposal =
				decision.kind === "rejected"
					? decision
					: structuredClone({ intent, outcomes, events: decision.events });
		}
		// Keep the final deadline check and the start of the write in one task.
		const dueBeforeCommit = this.#expireDue();
		if (dueBeforeCommit) {
			await dueBeforeCommit;
			return staleRevision;
		}
		if (!("events" in proposal)) return proposal;
		this.#proposals.set(key, proposal);
		return this.#commit(proposal.intent, proposal.outcomes, proposal.events);
	}

	async #commit(
		intent: Intent<A>,
		outcomes: readonly Outcome[],
		events: Entry<A, E>["events"],
	): Promise<Entry<A, E>> {
		const current = this.#committed;
		const entry: Entry<A, E> = {
			intent,
			outcomes,
			events,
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
		this.#receipts.set(intentKey(intent), entry);
		this.#proposals.clear();
		this.#syncTimer();
		for (const listener of this.#listeners) {
			queueMicrotask(() => {
				if (this.#listeners.has(listener)) listener(structuredClone(entry));
			});
		}
		return structuredClone(entry);
	}
}
