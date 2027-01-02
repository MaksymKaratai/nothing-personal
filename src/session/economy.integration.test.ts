import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startGame } from "../application/genesis";
import { replay } from "../application/replay";
import { canonical, content, defaultSettings, digest } from "../content";
import {
	type GameAction,
	gameRules,
	type MetroMarketEvent,
} from "../domain/game";
import { MemoryGameStore } from "../storage/memory";
import type { DecisionClock } from "./decision-clock";
import {
	GameSession,
	type IntentEnvelope,
	type SessionOptions,
} from "./session";
import { createGameOutcomeSource } from "./turn-outcomes";

const room = "market-session";
const seats = [
	{ id: "a", name: "Ada", marker: "triangle", ready: true },
	{ id: "b", name: "Bela", marker: "circle", ready: true },
];

let opened: GameSession<GameAction, MetroMarketEvent>[] = [];

function latch() {
	let signal!: () => void;
	const reached = new Promise<void>((resolve) => {
		signal = resolve;
	});
	return { reached, signal };
}

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ["Date", "performance", "setTimeout", "clearTimeout"],
	});
	vi.setSystemTime(2_000);
});

afterEach(async () => {
	await Promise.all(opened.map((session) => session.close()));
	opened = [];
	vi.useRealTimers();
});

async function fixture({
	purchaseSeconds = 60,
	roundLimit = 1,
	rolls = [1],
	marketFirst,
	decisionClock,
}: {
	purchaseSeconds?: number;
	roundLimit?: number | null;
	rolls?: readonly number[];
	marketFirst?: string;
	decisionClock?: DecisionClock;
} = {}) {
	const marketCards = content.events
		.filter(({ deck }) => deck === "market")
		.map(({ id }) => id);
	const genesis = await startGame(
		{
			room,
			gameplayHost: "a",
			committedAtUtcMs: 1000,
			seats,
			settings: { ...defaultSettings, purchaseSeconds, roundLimit },
		},
		{
			turnOrder: ["a", "b"],
			deckOrder: {
				city: content.events
					.filter(({ deck }) => deck === "city")
					.map(({ id }) => id),
				market: marketFirst
					? [marketFirst, ...marketCards.filter((id) => id !== marketFirst)]
					: marketCards,
			},
		},
	);
	const store = new MemoryGameStore<GameAction, MetroMarketEvent>();
	await store.create(genesis);
	const nextRoll = rolls[Symbol.iterator]();
	const readByte = vi.fn(() => {
		const roll = nextRoll.next();
		if (roll.done) throw new Error("Unexpected random outcome request");
		return roll.value - 1;
	});
	const options: SessionOptions<GameAction, MetroMarketEvent> = {
		store,
		rules: gameRules,
		clock: { nowUtcMs: Date.now },
		...(decisionClock ? { decisionClock } : {}),
		outcomes: createGameOutcomeSource(readByte),
		term: 1,
		hostEpoch: 0,
		authenticate: (actor) =>
			seats.some(({ id }) => id === actor) ? { room, actor } : null,
	};
	const session = await GameSession.open(room, options);
	opened.push(session);
	let nextId = 0;
	function frame(
		actor: string,
		action: GameAction,
	): IntentEnvelope<GameAction> {
		return {
			protocolVersion: genesis.compatibility.protocol,
			hostEpoch: 0,
			payload: {
				room,
				actor,
				id: `command-${nextId++}`,
				expectedRevision: session.projection(actor).revision,
				action,
			},
		};
	}
	async function send(actor: string, action: GameAction) {
		const reply = await session.receive(actor, frame(actor, action));
		if (!("events" in reply))
			throw new Error(`${action.kind} rejected: ${reply.reason}`);
		return reply;
	}
	async function save() {
		const saved = await store.load(room);
		if (!saved) throw new Error("Expected a committed session");
		return saved;
	}
	return { session, options, frame, send, save, readByte };
}

describe("committed decision clocks", () => {
	it("accepts an affordable purchase at 59,999 ms and cancels the old timeout", async () => {
		const { session, send, save } = await fixture();
		await send("a", { kind: "roll" });
		expect(session.timerRemainingMs()).toBe(60_000);
		await vi.advanceTimersByTimeAsync(59_999);
		expect(session.timerRemainingMs()).toBe(1);
		const entry = await send("a", { kind: "buyPermit", generation: 1 });
		expect(entry.events).toEqual([
			{ kind: "permitPurchased", seat: "a", permit: "P01", price: 80 },
		]);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(session.timerRemainingMs()).toBeNull();
		expect((await save()).entries).toHaveLength(2);
	});

	it.each([
		{ path: "fresh buy", retry: false, tickOnRead: 2 },
		{ path: "cached buy retry", retry: true, tickOnRead: 1 },
	])(
		"starts a $path write before a deadline microtask can run",
		async ({ retry, tickOnRead }) => {
			let monotonicMs = 0;
			let armed = false;
			let reads = 0;
			const { session, options, send, frame, save } = await fixture({
				decisionClock: {
					nowMs() {
						const time = monotonicMs;
						if (armed && ++reads === tickOnRead)
							queueMicrotask(() => {
								monotonicMs = 60_000;
							});
						return time;
					},
					schedule: () => () => {},
				},
			});
			vi.spyOn(options.clock, "nowUtcMs").mockImplementation(
				() => 2_000 + monotonicMs,
			);
			await send("a", { kind: "roll" });
			const buy = frame("a", { kind: "buyPermit", generation: 1 });
			const supply = vi.spyOn(options.outcomes, "supply");
			if (retry) {
				monotonicMs = 59_998;
				vi.spyOn(options.store, "append").mockRejectedValueOnce(
					new Error("Append interrupted"),
				);
				await expect(session.receive("a", buy)).rejects.toThrow(
					"Append interrupted",
				);
			}
			monotonicMs = 59_999;
			armed = true;
			const reply = await session.receive("a", buy);
			expect(monotonicMs).toBe(60_000);
			expect(reply).toMatchObject({
				committedAtUtcMs: 61_999,
				events: [{ kind: "permitPurchased" }],
			});
			expect(supply).toHaveBeenCalledTimes(1);
			expect((await save()).entries.at(-1)).toEqual(reply);
		},
	);

	it("expires a purchase when the deadline elapses during outcome supply", async () => {
		let monotonicMs = 0;
		const { session, options, send, frame, save } = await fixture({
			decisionClock: {
				nowMs: () => monotonicMs,
				schedule: () => () => {},
			},
		});
		await send("a", { kind: "roll" });
		const started = latch();
		const release = latch();
		vi.spyOn(options.outcomes, "supply").mockImplementationOnce(async () => {
			started.signal();
			await release.reached;
			return [];
		});
		monotonicMs = 59_999;
		const buy = frame("a", { kind: "buyPermit", generation: 1 });
		const reply = session.receive("a", buy);
		await started.reached;
		monotonicMs = 60_000;
		release.signal();
		expect(await reply).toEqual({ kind: "rejected", reason: "staleRevision" });
		expect(await session.receive("a", buy)).toEqual({
			kind: "rejected",
			reason: "staleRevision",
		});
		expect(
			(await save()).entries.map(({ intent }) => intent.action.kind),
		).toEqual(["roll", "expirePurchase"]);
		expect(session.projection("a")).toMatchObject({
			phase: "auction",
			timerGeneration: 2,
			players: [{ cash: 1050 }, { cash: 1050 }],
		});
	});

	it("rejects a buy at 60,000 ms and commits one expiry even if the callback is delayed", async () => {
		let monotonicMs = 0;
		const scheduled: (() => void)[] = [];
		const { session, send, frame, save } = await fixture({
			decisionClock: {
				nowMs: () => monotonicMs,
				schedule(_delay, callback) {
					scheduled.push(callback);
					return () => {};
				},
			},
		});
		await send("a", { kind: "roll" });
		const timeout = frame("a", { kind: "expirePurchase", generation: 1 });
		await expect(session.receive("a", timeout)).resolves.toMatchObject({
			kind: "rejected",
			reason: "illegalAction",
		});
		const buy = frame("a", { kind: "buyPermit", generation: 1 });
		monotonicMs = 60_000;
		expect(await session.receive("a", buy)).toMatchObject({
			kind: "rejected",
			reason: "staleRevision",
		});
		scheduled[0]?.();
		expect(await session.receive("a", buy)).toMatchObject({
			kind: "rejected",
			reason: "staleRevision",
		});
		expect(session.projection("a")).toMatchObject({
			phase: "auction",
			timerGeneration: 2,
			bidReservation: null,
		});
		expect(session.timerRemainingMs()).toBe(20_000);
		const saved = await save();
		expect(
			saved.entries.flatMap(({ events }) =>
				events.filter(({ kind }) => kind === "auctionOpened"),
			),
		).toEqual([{ kind: "auctionOpened", permit: "P01", reason: "expired" }]);
	});

	it("restores a matching checkpoint after interruption and ignores wall clock jumps and stale generations", async () => {
		const { session, options, send, frame, save } = await fixture();
		await send("a", { kind: "roll" });
		await vi.advanceTimersByTimeAsync(10_000);
		const purchaseCheckpoint = session.decisionCheckpoint();
		expect(purchaseCheckpoint).toEqual({ generation: 1, remainingMs: 50_000 });
		if (!purchaseCheckpoint) throw new Error("Missing purchase checkpoint");
		await send("a", { kind: "declinePurchase", generation: 1 });
		await vi.advanceTimersByTimeAsync(3_000);
		await send("b", { kind: "bid", generation: 2, amount: 10 });
		await vi.advanceTimersByTimeAsync(8_000);
		const spoof = frame("a", { kind: "closeAuction", generation: 3 });
		expect(await session.receive("a", spoof)).toMatchObject({
			reason: "illegalAction",
		});
		const auctionCheckpoint = await session.close();
		expect(auctionCheckpoint).toEqual({ generation: 3, remainingMs: 12_000 });
		if (!auctionCheckpoint) throw new Error("Missing auction checkpoint");
		await vi.advanceTimersByTimeAsync(120_000);
		vi.setSystemTime(999_999_999);
		const stale = await GameSession.open(room, {
			...options,
			decisionCheckpoint: purchaseCheckpoint,
		});
		opened.push(stale);
		expect(stale.timerRemainingMs()).toBe(20_000);
		await stale.close();
		const resumed = await GameSession.open(room, {
			...options,
			decisionCheckpoint: auctionCheckpoint,
		});
		opened.push(resumed);
		expect(resumed.projection("b")).toMatchObject({
			phase: "auction",
			bidReservation: { bidder: "b", amount: 10 },
		});
		expect(resumed.timerRemainingMs()).toBe(12_000);
		vi.setSystemTime(1_999_999_999);
		await vi.advanceTimersByTimeAsync(11_999);
		expect(resumed.timerRemainingMs()).toBe(1);
		expect(resumed.projection("b").phase).toBe("auction");
		await vi.advanceTimersByTimeAsync(1);
		expect(resumed.timerRemainingMs()).toBeNull();
		expect(resumed.projection("b")).toMatchObject({
			phase: "finalManagement",
			players: [{ cash: 1050 }, { cash: 1040 }],
		});
		expect(
			(await save()).entries
				.flatMap(({ events }) => events)
				.filter(({ kind }) => kind === "auctionClosed"),
		).toHaveLength(1);
	});

	it.each([
		{
			action: { kind: "passAuction", generation: 2 },
			generation: 2,
			remainingMs: 12_000,
			reservation: null,
		},
		{
			action: { kind: "bid", generation: 2, amount: 10 },
			generation: 3,
			remainingMs: 20_000,
			reservation: { bidder: "b", amount: 10 },
		},
	] as const)(
		"drains a delayed $action.kind write and freezes the final checkpoint before reopening",
		async ({ action, generation, remainingMs, reservation }) => {
			const { session, send, frame, options, save } = await fixture();
			await send("a", { kind: "roll" });
			await send("a", { kind: "declinePurchase", generation: 1 });
			await vi.advanceTimersByTimeAsync(8_000);

			const append = options.store.append.bind(options.store);
			const started = latch();
			const release = latch();
			const writes = vi
				.spyOn(options.store, "append")
				.mockImplementationOnce(async (...args) => {
					started.signal();
					await release.reached;
					await append(...args);
				});
			const entry = session.receive("b", frame("b", action));
			await started.reached;
			const queuedFrame = frame("a", { kind: "passAuction", generation: 2 });
			const queued = session.receive("a", queuedFrame);
			const drained = vi.fn();
			const shutdown = session.close();
			void shutdown.then(drained);
			try {
				expect(await session.receive("a", queuedFrame)).toEqual({
					kind: "rejected",
					reason: "sessionClosed",
				});
				await vi.advanceTimersByTimeAsync(30_000);
				expect(drained).not.toHaveBeenCalled();
				expect(await save()).toMatchObject({
					entries: [{ index: 1 }, { index: 2 }],
				});
				expect(session.decisionCheckpoint()).toEqual({
					generation: 2,
					remainingMs: 12_000,
				});
			} finally {
				release.signal();
			}
			const checkpoint = await shutdown;
			expect(checkpoint).toEqual({ generation, remainingMs });
			expect(await entry).toMatchObject({ index: 3, intent: { action } });
			expect(await queued).toEqual({
				kind: "rejected",
				reason: "sessionClosed",
			});
			expect(writes).toHaveBeenCalledTimes(1);
			if (!checkpoint) throw new Error("Missing checkpoint after shutdown");

			const resumed = await GameSession.open(room, {
				...options,
				decisionCheckpoint: checkpoint,
			});
			opened.push(resumed);
			expect(resumed.projection("a")).toMatchObject({
				revision: 3,
				phase: "auction",
				timerGeneration: generation,
				bidReservation: reservation,
			});
			expect(resumed.timerRemainingMs()).toBe(remainingMs);
			await vi.advanceTimersByTimeAsync(remainingMs);
			expect(resumed.projection("a")).toMatchObject({
				revision: 4,
				phase: "finalManagement",
			});
			expect((await save()).entries.at(-1)?.events).toEqual([
				{ kind: "auctionClosed", permit: "P01", winner: reservation },
			]);
		},
	);
});

describe("economy through the command bus", () => {
	it("settles bank debt once after duplicate delivery of a pledge", async () => {
		const { session, send, frame, save } = await fixture({
			roundLimit: 2,
			rolls: [1, 20, 5],
		});
		await send("a", { kind: "roll" });
		await send("a", { kind: "buyPermit", generation: 1 });
		await send("a", {
			kind: "proposeTrade",
			from: { seat: "a", permits: [], credits: 945 },
			to: { seat: "b", permits: [], credits: 0 },
		});
		const offer = session.projection("b").offer;
		if (!offer) throw new Error("Expected an open offer");
		await send("b", {
			kind: "acceptTrade",
			offerId: offer.id,
			offerRevision: offer.revision,
		});
		await send("a", { kind: "endTurn" });
		await send("b", { kind: "roll" });
		await send("b", { kind: "endTurn" });
		await send("a", { kind: "roll" });
		expect(session.projection("a")).toMatchObject({
			phase: "debt",
			obligation: { amount: 65 },
			players: [{ cash: 25 }, { cash: 1995 }],
		});
		const pledge = frame("a", { kind: "pledge", permit: "P01" });
		const [settlement, duplicate] = await Promise.all([
			session.receive("a", pledge),
			session.receive("a", pledge),
		]);
		expect(duplicate).toEqual(settlement);
		expect(settlement).toMatchObject({
			events: [
				{ kind: "permitManaged" },
				{ kind: "obligationSettled" },
				{ kind: "managementOpened" },
			],
		});
		expect(session.projection("a")).toMatchObject({
			phase: "finalManagement",
			obligation: null,
			players: [{ cash: 0 }, { cash: 1995 }],
			bankFlow: 105,
		});
		const saved = await save();
		expect(
			saved.entries
				.flatMap(({ events }) => events)
				.filter(({ kind }) => kind === "obligationSettled"),
		).toHaveLength(1);
		expect((await replay(saved, gameRules)).game.players[0]?.cash).toBe(0);
	});

	it("reconnects with the recorded chained service movement, rent and balances", async () => {
		const { session, options, send, save, readByte } = await fixture({
			roundLimit: 3,
			rolls: [20, 12, 10, 14, 8],
			marketFirst: "MARKET-06",
		});
		await send("a", { kind: "roll" });
		await send("a", { kind: "endTurn" });
		await send("b", { kind: "roll" });
		await send("b", { kind: "buyPermit", generation: 1 });
		await send("b", { kind: "endTurn" });
		await send("a", { kind: "roll" });
		await send("a", { kind: "endTurn" });
		await send("b", { kind: "roll" });
		await send("b", { kind: "buyPermit", generation: 2 });
		await send("b", { kind: "endTurn" });
		const chain = await send("a", { kind: "roll" });
		expect(chain.outcomes).toEqual([{ kind: "d20", value: 8 }]);
		expect(chain.events.filter(({ kind }) => kind === "moved")).toMatchObject([
			{ from: 0, path: [1, 2, 3, 4, 5, 6, 7, 8], destination: 8 },
			{ from: 8, path: [9, 10, 11, 12], destination: 12 },
		]);
		expect(chain.events).toContainEqual(
			expect.objectContaining({
				kind: "obligationSettled",
				obligation: expect.objectContaining({ amount: 56 }),
			}),
		);
		const before = session.projection("b");
		expect(before).toMatchObject({
			roll: 8,
			phase: "finalManagement",
			players: [
				{ cash: 1144, position: 12 },
				{ cash: 846, position: 26 },
			],
		});
		await session.close();
		const resumed = await GameSession.open(room, options);
		opened.push(resumed);
		expect(resumed.projection("b")).toEqual(before);
		expect((await save()).entries.at(-1)).toEqual(chain);
		expect(readByte).toHaveBeenCalledTimes(5);
	});

	it("plays a custom 90-second purchase through auction, payments, pledge, trade and final score", async () => {
		const { session, send, frame, save, readByte } = await fixture({
			purchaseSeconds: 90,
			rolls: [1, 6],
		});
		await send("a", { kind: "roll" });
		await vi.advanceTimersByTimeAsync(89_999);
		expect(session.projection("a").phase).toBe("purchase");
		await vi.advanceTimersByTimeAsync(1);
		expect(session.projection("a").phase).toBe("auction");
		await vi.advanceTimersByTimeAsync(15_000);
		const bid = frame("b", { kind: "bid", generation: 2, amount: 10 });
		const [firstBid, repeatBid] = await Promise.all([
			session.receive("b", bid),
			session.receive("b", bid),
		]);
		expect(repeatBid).toEqual(firstBid);
		expect(session.timerRemainingMs()).toBe(20_000);
		await vi.advanceTimersByTimeAsync(5_000);
		await send("a", { kind: "passAuction", generation: 3 });
		expect(session.timerRemainingMs()).toBe(15_000);
		const bidTooHigh = frame("a", { kind: "bid", generation: 3, amount: 1051 });
		const beforeReject = await digest(session.projection("a"));
		expect(await session.receive("a", bidTooHigh)).toMatchObject({
			kind: "rejected",
		});
		expect(await digest(session.projection("a"))).toBe(beforeReject);
		expect(session.timerRemainingMs()).toBe(15_000);
		await vi.advanceTimersByTimeAsync(15_000);
		expect(session.projection("a")).toMatchObject({
			phase: "finalManagement",
			bankFlow: 10,
			players: [{ cash: 1050 }, { cash: 1040 }],
		});
		await send("a", { kind: "endTurn" });
		await send("b", { kind: "roll" });
		expect(session.projection("b").players[1]?.cash).toBe(975);
		await send("b", { kind: "pledge", permit: "P01" });
		expect(session.projection("b").players[1]?.cash).toBe(1015);
		await send("b", { kind: "redeem", permit: "P01" });
		await send("b", {
			kind: "proposeTrade",
			from: { seat: "b", permits: ["P01"], credits: 0 },
			to: { seat: "a", permits: [], credits: 25 },
		});
		const offer = session.projection("a").offer;
		if (!offer) throw new Error("Expected an open offer");
		const accept = frame("a", {
			kind: "acceptTrade",
			offerId: offer.id,
			offerRevision: offer.revision,
		});
		const [settlement, repeat] = await Promise.all([
			session.receive("a", accept),
			session.receive("a", accept),
		]);
		expect(repeat).toEqual(settlement);
		expect(settlement).toMatchObject({ events: [{ kind: "tradeAccepted" }] });
		await send("b", { kind: "endTurn" });
		const finished = session.projection("a");
		expect(finished).toMatchObject({
			phase: "finished",
			bankFlow: 83,
			players: [{ cash: 1025 }, { cash: 992 }],
			result: {
				winners: ["a"],
				rankings: [
					{ seat: "a", rank: 1, netWorth: 1065 },
					{ seat: "b", rank: 2, netWorth: 992 },
				],
			},
		});
		expect(finished.permits.find(({ id }) => id === "P01")).toMatchObject({
			owner: "a",
			stage: 0,
			pledged: false,
		});
		expect(
			await session.receive("a", frame("a", { kind: "roll" })),
		).toMatchObject({ kind: "rejected" });
		const saved = await save();
		const events = saved.entries.flatMap((entry) => entry.events);
		for (const kind of [
			"auctionOpened",
			"bidAccepted",
			"auctionClosed",
			"tradeAccepted",
			"matchScored",
		]) {
			expect(events.filter((event) => event.kind === kind)).toHaveLength(1);
		}
		const rebuilt = await replay(JSON.parse(JSON.stringify(saved)), gameRules);
		expect(canonical(rebuilt)).toBe(canonical(await replay(saved, gameRules)));
		expect(rebuilt.game).toMatchObject({
			phase: "finished",
			result: finished.result,
		});
		expect(readByte).toHaveBeenCalledTimes(2);
	});

	it("finishes unlimited play immediately after confirmed player-creditor bankruptcy", async () => {
		const { session, send, save } = await fixture({
			roundLimit: null,
			rolls: [1, 3, 2],
		});
		await send("a", { kind: "roll" });
		await send("a", { kind: "buyPermit", generation: 1 });
		await send("a", {
			kind: "proposeTrade",
			from: { seat: "a", permits: [], credits: 960 },
			to: { seat: "b", permits: [], credits: 0 },
		});
		const offer = session.projection("a").offer;
		if (!offer) throw new Error("Expected an open offer");
		await send("b", {
			kind: "acceptTrade",
			offerId: offer.id,
			offerRevision: offer.revision,
		});
		await send("a", { kind: "endTurn" });
		await send("b", { kind: "roll" });
		await send("b", { kind: "buyPermit", generation: 2 });
		await send("b", { kind: "endTurn" });
		await send("a", { kind: "roll" });
		expect(session.projection("a")).toMatchObject({
			phase: "debt",
			obligation: {
				amount: 11,
				payer: "a",
				creditor: { kind: "player", seat: "b" },
			},
		});
		const eliminated = await send("a", {
			kind: "declareBankruptcy",
			confirmed: true,
		});
		expect(eliminated.events).toContainEqual({
			kind: "matchEnded",
			reason: "lastSurvivor",
		});
		const final = session.projection("a");
		expect(final).toMatchObject({
			phase: "finished",
			bankFlow: 175,
			players: [
				{ cash: 0, eliminated: true },
				{ cash: 1925, eliminated: false },
			],
			result: {
				winners: ["b"],
				rankings: [
					{ seat: "b", rank: 1, netWorth: 1972 },
					{ seat: "a", rank: 2, netWorth: 0 },
				],
			},
		});
		expect(final.permits.find(({ id }) => id === "P01")).toMatchObject({
			owner: null,
			pledged: false,
			stage: 0,
		});
		expect((await replay(await save(), gameRules)).game.result).toEqual(
			final.result,
		);
	});
});
