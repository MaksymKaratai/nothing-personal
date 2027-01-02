import type { Genesis, LobbySetup } from "../application/genesis";
import type { GameStore } from "../application/store";
import {
	type GameAction,
	type TableEvent,
	type TableLogEntry,
	tableLogEntry,
} from "../application/table";
import { gameRules } from "../domain/game";
import {
	type DecisionCheckpoint,
	type DecisionClock,
	monotonicClock,
} from "./decision-clock";
import { type CommitClock, GameSession, type OutcomeSource } from "./session";
import {
	createGameOutcomeSource,
	createShuffledGenesis,
} from "./turn-outcomes";

const hostGraceMs = 120_000;
type Session = GameSession<GameAction, TableEvent>;

type HostPause = Readonly<{
	deadline: number;
	volunteers: readonly string[];
}>;

export type LocalSnapshot = Readonly<{
	host: string;
	pause: HostPause | null;
	changingHost: boolean;
	entries: readonly TableLogEntry[];
	notice: string;
}>;

type LocalDependencies = Readonly<{
	store: GameStore<GameAction, TableEvent>;
	decisionClock?: DecisionClock;
	commitClock?: CommitClock;
	outcomes?: OutcomeSource<GameAction>;
	start?: (setup: LobbySetup) => Promise<Genesis>;
}>;

export type OpenLocalTable = (setup: LobbySetup) => Promise<LocalTable>;

export class LocalTable {
	#session!: Session;
	#clock: DecisionClock;
	#epoch = 0;
	#snapshot: LocalSnapshot;
	#subscribers = new Set<() => void>();
	#unsubscribe?: () => void;
	#cancelGrace?: () => void;
	#closed = false;

	private constructor(
		private readonly genesis: Genesis,
		private readonly options: LocalDependencies,
	) {
		this.#clock = options.decisionClock ?? monotonicClock;
		this.#snapshot = {
			host: genesis.gameplayHost,
			pause: null,
			changingHost: false,
			entries: [],
			notice: "",
		};
	}

	static async open(
		setup: LobbySetup,
		options: LocalDependencies,
	): Promise<LocalTable> {
		const genesis = await (options.start ?? createShuffledGenesis)(setup);
		await options.store.create(genesis);
		const table = new LocalTable(genesis, options);
		await table.#connect();
		return table;
	}

	getSnapshot = (): LocalSnapshot => this.#snapshot;

	subscribe = (listener: () => void): (() => void) => {
		this.#subscribers.add(listener);
		return () => this.#subscribers.delete(listener);
	};

	view(viewer: string) {
		return this.#session.projection(viewer);
	}

	timerRemainingMs() {
		return this.#session.timerRemainingMs();
	}

	hostRemainingMs() {
		const pause = this.#snapshot.pause;
		return pause ? Math.max(0, pause.deadline - this.#clock.nowMs()) : null;
	}

	canReplaceHost() {
		const voters = this.genesis.seats.length;
		return voters - 1 > voters / 2;
	}

	async submit(
		actor: string,
		action: GameAction,
		expectedRevision = this.view(actor).revision,
	) {
		if (this.#closed || this.#snapshot.pause || this.#snapshot.changingHost) {
			return { kind: "rejected", reason: "sessionClosed" } as const;
		}
		return this.#session.receive(actor, {
			protocolVersion: this.genesis.compatibility.protocol,
			hostEpoch: this.#epoch,
			payload: {
				room: this.genesis.room,
				actor,
				action,
				id: crypto.randomUUID(),
				expectedRevision,
			},
		});
	}

	async loseHost() {
		if (this.#closed || this.#snapshot.pause || this.#snapshot.changingHost)
			return;
		this.#update({ changingHost: true, notice: "" });
		await this.#session.close();
		if (this.#closed) return;
		this.#update({
			changingHost: false,
			pause: { deadline: this.#clock.nowMs() + hostGraceMs, volunteers: [] },
		});
		this.#cancelGrace = this.#clock.schedule(hostGraceMs, () => {
			void this.#assignHost().catch(() =>
				this.#update({ notice: "Host assignment failed. Try again." }),
			);
		});
	}

	async volunteer(seat: string) {
		const { pause, host, changingHost } = this.#snapshot;
		if (
			!pause ||
			this.#closed ||
			changingHost ||
			!this.canReplaceHost() ||
			seat === host ||
			pause.volunteers.includes(seat) ||
			!this.genesis.seats.some(({ id }) => id === seat)
		)
			return;
		this.#update({
			pause: { ...pause, volunteers: [...pause.volunteers, seat] },
		});
		if (this.hostRemainingMs() === 0) await this.#assignHost();
	}

	async restoreHost() {
		if (!this.#snapshot.pause || this.#closed || this.#snapshot.changingHost)
			return;
		if (this.hostRemainingMs() === 0 && this.canReplaceHost()) {
			await this.#assignHost();
			return;
		}
		await this.#resume(this.#snapshot.host);
	}

	waitForHost() {
		if (this.#snapshot.pause)
			this.#update({
				notice: "Waiting for the host. The game clock is paused.",
			});
	}

	redactedLog() {
		const { room, settings, seats, turnOrder, compatibility } = this.genesis;
		return {
			room,
			settings,
			seats,
			turnOrder,
			compatibility,
			entries: this.#snapshot.entries,
		};
	}

	async close() {
		this.#closed = true;
		this.#cancelGrace?.();
		this.#unsubscribe?.();
		await this.#session.close();
	}

	async #assignHost() {
		const { pause, host, changingHost } = this.#snapshot;
		if (!pause || this.#closed || changingHost || this.hostRemainingMs() !== 0)
			return;
		if (!this.canReplaceHost()) {
			this.#update({
				notice: "Waiting for the host. A majority of seats is required.",
			});
			return;
		}
		const replacement =
			pause.volunteers[0] ??
			this.genesis.turnOrder.find((seat) => seat !== host);
		if (replacement) await this.#resume(replacement);
	}

	async #resume(host: string) {
		this.#update({ changingHost: true });
		const replaced = host !== this.#snapshot.host;
		if (replaced) this.#epoch++;
		try {
			await this.#connect(this.#session.decisionCheckpoint() ?? undefined);
		} catch (error) {
			if (replaced) this.#epoch--;
			this.#update({ changingHost: false });
			throw error;
		}
		if (this.#closed) return;
		this.#cancelGrace?.();
		const name = this.genesis.seats.find(({ id }) => id === host)?.name;
		this.#update({
			host,
			pause: null,
			changingHost: false,
			notice: replaced
				? `${name} took host responsibility. Play resumed.`
				: `${name} returned. Play resumed.`,
		});
	}

	async #connect(checkpoint?: DecisionCheckpoint) {
		const session = await GameSession.open(this.genesis.room, {
			store: this.options.store,
			rules: gameRules,
			clock: this.options.commitClock ?? { nowUtcMs: Date.now },
			decisionClock: this.#clock,
			...(checkpoint ? { decisionCheckpoint: checkpoint } : {}),
			outcomes: this.options.outcomes ?? createGameOutcomeSource(),
			term: this.#epoch + 1,
			hostEpoch: this.#epoch,
			authenticate: (actor) =>
				this.genesis.seats.some(({ id }) => id === actor)
					? { room: this.genesis.room, actor }
					: null,
		});
		if (this.#closed) {
			await session.close();
			return;
		}
		this.#unsubscribe?.();
		this.#session = session;
		this.#unsubscribe = session.subscribe((entry) => {
			this.#update({
				entries: [...this.#snapshot.entries, tableLogEntry(entry)],
				notice: "",
			});
		});
	}

	#update(changes: Partial<LocalSnapshot>) {
		this.#snapshot = { ...this.#snapshot, ...changes };
		for (const listener of this.#subscribers) listener();
	}
}
