import type { GameAction } from "../src/application/table";
import type { LocalTable } from "../src/session/local-table";
import type { LocalFixtureFactory } from "./local-fixture-support";

const first = "seat-1";
const second = "seat-2";
const names = ["Ada", "Bram"];

async function commit(table: LocalTable, seat: string, action: GameAction) {
	const reply = await table.submit(seat, action);
	if ("kind" in reply) {
		throw new Error(`Fixture action ${action.kind} rejected: ${reply.reason}`);
	}
}

async function rollAndBuy(table: LocalTable, seat: string) {
	await commit(table, seat, { kind: "roll" });
	await commit(table, seat, {
		kind: "buyPermit",
		generation: table.view(seat).timerGeneration,
	});
}

async function portfolios(table: LocalTable) {
	await rollAndBuy(table, first);
	await commit(table, first, { kind: "endTurn" });
	await rollAndBuy(table, second);
	await commit(table, second, { kind: "endTurn" });
	await rollAndBuy(table, first);
}

export const controlsFixtures = {
	async bidding(createTable) {
		const table = await createTable({ names, rolls: [1] });
		await commit(table, first, { kind: "roll" });
		await commit(table, first, {
			kind: "declinePurchase",
			generation: table.view(first).timerGeneration,
		});
		return table;
	},
	async inspection(createTable) {
		const table = await createTable({ names, rolls: [10, 20] });
		await commit(table, first, { kind: "roll" });
		await commit(table, first, { kind: "endTurn" });
		await commit(table, second, { kind: "roll" });
		await commit(table, second, { kind: "endTurn" });
		return table;
	},
	async trade(createTable) {
		const table = await createTable({ names, rolls: [1, 12, 2, 8, 1] });
		await portfolios(table);
		await commit(table, first, { kind: "endTurn" });
		await commit(table, second, { kind: "roll" });
		await commit(table, second, { kind: "endTurn" });
		await rollAndBuy(table, first);
		return table;
	},
	async debt(createTable) {
		const table = await createTable({ names, rolls: [1, 12, 2, 8, 1, 10, 2] });
		await portfolios(table);
		await commit(table, first, { kind: "upgrade", permit: "P01" });
		await commit(table, first, { kind: "endTurn" });
		await commit(table, second, { kind: "roll" });
		await commit(table, second, { kind: "endTurn" });
		await rollAndBuy(table, first);
		await commit(table, first, { kind: "pledge", permit: "P04" });
		const credits =
			(table.view(first).players.find(({ id }) => id === first)?.cash ?? 0) -
			25;
		await commit(table, first, {
			kind: "proposeTrade",
			from: { seat: first, credits, permits: [] },
			to: { seat: second, credits: 0, permits: [] },
		});
		const offer = table.view(second).offer;
		if (!offer) throw new Error("Missing fixture trade.");
		await commit(table, second, {
			kind: "acceptTrade",
			offerId: offer.id,
			offerRevision: offer.revision,
		});
		await commit(table, first, { kind: "endTurn" });
		await commit(table, second, { kind: "roll" });
		await commit(table, second, { kind: "endTurn" });
		await commit(table, first, { kind: "roll" });
		return table;
	},
} satisfies Record<
	string,
	(createTable: LocalFixtureFactory) => Promise<LocalTable>
>;
