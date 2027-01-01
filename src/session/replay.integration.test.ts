import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createGenesis } from "../application/genesis";
import { replay, runTrace } from "../application/replay";
import type { SavedGame } from "../application/store";
import {
	canonical,
	content,
	contentDigest,
	defaultSettings,
	digest,
	versions,
} from "../content";
import type { GameRules, Intent, Outcome } from "../domain/rules";
import { initialState } from "../domain/state";
import { MemoryGameStore } from "../storage/memory";
import { MemoryNetwork } from "../transport/memory";
import { ScriptedOutcomes } from "./scripted-outcomes";
import {
	GameSession,
	type IntentEnvelope,
	type SessionOptions,
} from "./session";

const actionSchema = z.strictObject({ kind: z.literal("roll") });
type TestAction = z.infer<typeof actionSchema>;
type TestEvent = Readonly<{ kind: "rolled"; value: number }>;

// This fixture records a supplied value to exercise the contracts without a turn engine.
const rules: GameRules<TestAction, TestEvent> = {
	parseAction(value) {
		const parsed = actionSchema.safeParse(value);
		return parsed.success ? parsed.data : null;
	},
	decide(state, intent, supplied) {
		if (state.activeSeat !== intent.actor) {
			return { kind: "rejected", reason: "illegalAction" };
		}
		const [roll] = supplied;
		if (supplied.length !== 1 || roll?.kind !== "d20") {
			return { kind: "rejected", reason: "invalidOutcome" };
		}
		return {
			kind: "accepted",
			events: [{ kind: "rolled", value: roll.value }],
		};
	},
	apply(state, event) {
		return { ...state, roll: event.value };
	},
	legalActions(state, viewer) {
		return [
			{
				action: { kind: "roll" },
				disabledReason:
					viewer === state.activeSeat ? null : "Wait for your turn",
			},
		];
	},
};

const room = "test-room";
const roll: Intent<TestAction> = {
	room,
	actor: "a",
	id: "roll-1",
	expectedRevision: 0,
	action: { kind: "roll" },
};
const firstOutcome = [{ kind: "d20", value: 8 }] as const;
const nextOutcome = [{ kind: "d20", value: 9 }] as const;
const envelope: IntentEnvelope<TestAction> = {
	protocolVersion: versions.protocol,
	hostEpoch: 0,
	payload: roll,
};

async function fixture(outcomes: readonly Outcome[] = firstOutcome) {
	const genesis = await createGenesis({
		room,
		gameplayHost: "b",
		settings: { ...defaultSettings, purchaseSeconds: 90 },
		seats: [
			{ id: "a", name: "Anya", marker: "triangle" },
			{ id: "b", name: "Basil", marker: "circle" },
		],
		turnOrder: ["a", "b"],
		deckOrder: {
			city: content.events
				.filter(({ deck }) => deck === "city")
				.map(({ id }) => id),
			market: content.events
				.filter(({ deck }) => deck === "market")
				.map(({ id }) => id)
				.reverse(),
		},
		committedAtUtcMs: Date.now(),
	});
	const store = new MemoryGameStore<TestAction, TestEvent>();
	await store.create(genesis);
	const scripted = new ScriptedOutcomes<TestAction>([
		{ intent: roll, outcomes },
	]);
	const supply = vi.fn(scripted.supply.bind(scripted));
	const clock = vi.fn(Date.now);
	const options: SessionOptions<TestAction, TestEvent> = {
		store,
		rules,
		clock: { nowUtcMs: clock },
		outcomes: { supply },
		term: 1,
		hostEpoch: 0,
		authenticate(connection) {
			if (connection === "peer-a") return { room, actor: "a" };
			if (connection === "peer-b") return { room, actor: "b" };
			return null;
		},
	};
	const session = await GameSession.open(room, options);
	return { session, store, genesis, supply, clock, options };
}

async function reopenRoom(saved: SavedGame<TestAction, TestEvent>) {
	const factory = new IDBFactory();
	const open = () =>
		new Promise<IDBDatabase>((resolve, reject) => {
			const request = factory.open("foundation", 1);
			request.onupgradeneeded = () => request.result.createObjectStore("rooms");
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	const writer = await open();
	const key = saved.genesis.room;
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = writer.transaction("rooms", "readwrite");
			tx.objectStore("rooms").add(canonical(saved), key);
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error);
		});
	} finally {
		writer.close();
	}
	const reader = await open();
	try {
		const read = (id: string) =>
			new Promise<string | undefined>((resolve, reject) => {
				const req = reader.transaction("rooms").objectStore("rooms").get(id);
				req.onsuccess = () => resolve(req.result);
				req.onerror = () => reject(req.error);
			});
		expect(await read(`${key}-other`)).toBeUndefined();
		const bytes = await read(key);
		if (bytes === undefined) throw new Error("Missing room after reopen");
		expect(bytes).toBe(canonical(saved));
		return JSON.parse(bytes) as SavedGame<TestAction, TestEvent>;
	} finally {
		reader.close();
	}
}

describe("foundation session", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
	});

	afterEach(() => vi.useRealTimers());

	it("loads five inputs, persists genesis and replays canonical bytes and digest in a new instance", async () => {
		const { session, store, genesis, supply, clock, options } = await fixture();
		expect([
			content.board.length,
			content.districts.length,
			content.events.length,
			content.permits.length,
		]).toEqual([30, 6, 20, 22]);
		expect(content.config.mapId).toBe(genesis.compatibility.mapId);
		expect(genesis.compatibility.contentDigest).toBe(await contentDigest());
		expect(await store.load(room)).toEqual({ genesis, entries: [] });
		expect(session.projection("b").legalActions[0]?.disabledReason).toBe(
			"Wait for your turn",
		);

		const transport = new MemoryNetwork();
		const host = transport.open("host");
		const peer = transport.open("peer-a");
		await peer.connect(await peer.discover("host"));
		host.onMessage(
			(sender, frame) =>
				void session
					.receive(sender, frame)
					.then((reply) => host.send(sender, reply)),
		);
		const result = new Promise<unknown>((resolve) =>
			peer.onMessage((_sender, reply) => resolve(reply)),
		);
		vi.setSystemTime(genesis.committedAtUtcMs + 500);
		await peer.send("host", envelope);
		const entry = await result;
		expect(entry).toEqual({
			index: 1,
			term: 1,
			intent: roll,
			outcomes: firstOutcome,
			events: [{ kind: "rolled", value: 8 }],
			committedAtUtcMs: genesis.committedAtUtcMs + 500,
		});
		host.close();

		const saved = await store.load(room);
		if (!saved) throw new Error("Expected the committed game to persist");
		const replicaSave = await reopenRoom(saved);
		const replicaStore = new MemoryGameStore<TestAction, TestEvent>();
		await replicaStore.create(replicaSave.genesis);
		for (const replicaEntry of replicaSave.entries) {
			await replicaStore.append(room, 0, replicaEntry);
		}

		vi.setSystemTime(genesis.committedAtUtcMs + 1000);
		const replica = await GameSession.open(room, {
			...options,
			store: replicaStore,
		});
		expect(canonical(replica.projection("a"))).toBe(
			canonical(session.projection("a")),
		);
		expect(replica.projection("a")).not.toHaveProperty("decks");
		expect(await replica.receive("peer-a", envelope)).toEqual(entry);
		expect(supply).toHaveBeenCalledTimes(1);
		expect(clock).toHaveBeenCalledTimes(1);

		const independentSave = await replicaStore.load(room);
		if (!independentSave)
			throw new Error("Expected the replica game to persist");
		const firstReplay = await replay(saved, rules);
		const replicaReplay = await replay(independentSave, rules);
		expect(canonical(replicaReplay)).toBe(canonical(firstReplay));
		expect(await digest(replicaReplay)).toBe(await digest(firstReplay));
		expect(firstReplay).toEqual({
			genesis,
			game: { ...initialState(genesis), revision: 1, roll: 8 },
			lastIndex: 1,
			lastTerm: 1,
			lastGameplayCommitAtUtcMs: genesis.committedAtUtcMs + 500,
		});
	});

	it("binds actor identity, rejects client outcomes and checks protocol, epoch and revision", async () => {
		const { session, store, genesis, supply, clock } = await fixture();
		await expect(session.receive("unknown", envelope)).resolves.toMatchObject({
			reason: "unauthenticated",
		});
		await expect(session.receive("peer-b", envelope)).resolves.toMatchObject({
			reason: "wrongActor",
		});
		await expect(
			session.receive("peer-a", { ...envelope, protocolVersion: 2 }),
		).resolves.toMatchObject({ reason: "incompatibleProtocol" });
		await expect(
			session.receive("peer-a", { ...envelope, hostEpoch: 1 }),
		).resolves.toMatchObject({ reason: "staleHostEpoch" });
		await expect(
			session.receive("peer-a", { ...envelope, outcomes: firstOutcome }),
		).resolves.toMatchObject({ reason: "invalidEnvelope" });
		await expect(
			session.receive("peer-a", {
				...envelope,
				payload: { ...roll, action: { kind: "roll", value: 20 } },
			}),
		).resolves.toMatchObject({ reason: "invalidAction" });
		await expect(
			session.receive("peer-a", {
				...envelope,
				payload: { ...roll, expectedRevision: 1 },
			}),
		).resolves.toMatchObject({ reason: "staleRevision" });
		expect(supply).not.toHaveBeenCalled();
		expect(clock).not.toHaveBeenCalled();
		expect(await store.load(room)).toEqual({ genesis, entries: [] });
	});

	it("deduplicates before checking revision and rejects a different command under the same ID", async () => {
		const { session, store, supply } = await fixture();
		const [first, retry] = await Promise.all([
			session.receive("peer-a", envelope),
			session.receive("peer-a", envelope),
		]);
		expect(retry).toEqual(first);
		await expect(
			session.receive("peer-a", {
				...envelope,
				payload: { ...roll, expectedRevision: 1 },
			}),
		).resolves.toMatchObject({ reason: "intentIdConflict" });
		expect(supply).toHaveBeenCalledTimes(1);
		expect((await store.load(room))?.entries).toHaveLength(1);
		expect(session.projection("a").revision).toBe(1);

		Object.assign(first, { term: 100 });
		Object.assign(session.projection("a").players[0] ?? {}, { cash: 1 });
		await expect(session.receive("peer-a", envelope)).resolves.toMatchObject({
			term: 1,
		});
		expect(session.projection("a").players[0]?.cash).toBe(1050);
	});

	it.each([
		{ outcomes: [] },
		{ outcomes: [{ kind: "d20", value: 0 }] },
		{ outcomes: [{ kind: "d20", value: 1.5 }] },
		{ outcomes: [{ kind: "d20", value: 21 }] },
		{
			outcomes: [
				{ kind: "d20", value: 8 },
				{ kind: "d20", value: 9 },
			],
		},
	] satisfies { outcomes: readonly Outcome[] }[])(
		"rejects malformed supplied outcomes $outcomes",
		async ({ outcomes }) => {
			const { session, store, clock } = await fixture(outcomes);
			await expect(session.receive("peer-a", envelope)).resolves.toMatchObject({
				reason: "invalidOutcome",
			});
			expect((await store.load(room))?.entries).toHaveLength(0);
			expect(clock).not.toHaveBeenCalled();
		},
	);

	it("keeps the log index distinct from revision and reports the first difference in a trace", async () => {
		const { store, session } = await fixture();
		await session.receive("peer-a", envelope);
		const saved = await store.load(room);
		const first = saved?.entries[0];
		if (!saved || !first) throw new Error("Expected a committed entry");

		const spaced = { ...saved, entries: [{ ...first, index: 5 }] };
		const expected = await replay(spaced, rules);
		expect(expected.game.revision).toBe(1);
		expect(expected.lastIndex).toBe(5);

		const print = vi.fn();
		await expect(runTrace(spaced, rules, expected, print)).resolves.toBe(true);
		expect(print).not.toHaveBeenCalled();

		const genesis = spaced.genesis;
		const incompatible = {
			...genesis,
			compatibility: { ...genesis.compatibility, rules: "0.2" },
		};
		await expect(
			runTrace({ ...spaced, genesis: incompatible }, rules, expected, print),
		).resolves.toBe(false);
		expect(print).toHaveBeenLastCalledWith(
			"Replay diverged at log index 0, field $.genesis.compatibility.rules",
		);
		await expect(
			runTrace(
				{ ...spaced, entries: JSON.parse("[null]") },
				rules,
				expected,
				print,
			),
		).resolves.toBe(false);
		expect(print).toHaveBeenLastCalledWith(
			"Replay diverged at log index 1, field $.entries[0]",
		);
		for (const [entry, path] of [
			[
				{ ...first, intent: { ...first.intent, expectedRevision: -1 } },
				"$.intent.expectedRevision",
			],
			[
				{ ...first, outcomes: [{ kind: "d20", value: 21 }] },
				"$.outcomes[0].value",
			],
		] as const) {
			await expect(
				runTrace({ ...saved, entries: [entry] }, rules, expected, print),
			).resolves.toBe(false);
			expect(print).toHaveBeenLastCalledWith(
				`Replay diverged at log index 1, field ${path}`,
			);
		}
		const tampered = {
			...saved,
			entries: [{ ...first, events: [{ kind: "rolled", value: 3 }] as const }],
		};
		await expect(runTrace(tampered, rules, expected, print)).resolves.toBe(
			false,
		);
		expect(print).toHaveBeenLastCalledWith(
			"Replay diverged at log index 1, field $.events[0].value",
		);
		await expect(
			runTrace(
				spaced,
				rules,
				{ ...expected, game: { ...expected.game, roll: 9 } },
				print,
			),
		).resolves.toBe(false);
		expect(print).toHaveBeenLastCalledWith(
			"Replay result differs at $.game.roll",
		);
	});

	it("keeps the accepted roll after a failed append and publishes it on an exact retry", async () => {
		const { session, store, supply } = await fixture();
		supply.mockReturnValueOnce(firstOutcome).mockReturnValueOnce(nextOutcome);
		vi.spyOn(store, "append").mockRejectedValueOnce(new Error("Write failed"));
		await expect(session.receive("peer-a", envelope)).rejects.toThrow(
			"Write failed",
		);
		expect(session.projection("a")).toMatchObject({ revision: 0, roll: null });
		await expect(
			session.receive("peer-a", {
				...envelope,
				payload: { ...roll, expectedRevision: 1 },
			}),
		).resolves.toMatchObject({ reason: "intentIdConflict" });
		await expect(session.receive("peer-a", envelope)).resolves.toMatchObject({
			outcomes: firstOutcome,
		});
		expect(session.projection("a")).toMatchObject({ revision: 1, roll: 8 });
		expect(supply).toHaveBeenCalledTimes(1);
		await expect(
			session.receive("peer-a", {
				...envelope,
				payload: { ...roll, id: "roll-2", expectedRevision: 1 },
			}),
		).resolves.toMatchObject({ outcomes: nextOutcome });
	});

	it("rejects a pending intent as stale when another intent commits first", async () => {
		const { session, store, supply } = await fixture();
		supply.mockReturnValueOnce(firstOutcome).mockReturnValueOnce(nextOutcome);
		vi.spyOn(store, "append").mockRejectedValueOnce(new Error("Write failed"));
		await expect(session.receive("peer-a", envelope)).rejects.toThrow(
			"Write failed",
		);
		await expect(
			session.receive("peer-a", {
				...envelope,
				payload: { ...roll, id: "roll-2" },
			}),
		).resolves.toMatchObject({ outcomes: nextOutcome });
		await expect(session.receive("peer-a", envelope)).resolves.toMatchObject({
			reason: "staleRevision",
		});
		expect(session.projection("a")).toMatchObject({ revision: 1, roll: 9 });
		expect(supply).toHaveBeenCalledTimes(2);
	});
});
