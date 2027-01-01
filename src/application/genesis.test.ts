import { describe, expect, it } from "vitest";
import { content, defaultSettings, versions } from "../content";
import { initialState } from "../domain/state";
import { createGenesis, startGame, validateGenesis } from "./genesis";

function startingGame() {
	return {
		room: "test-room",
		settings: { ...defaultSettings, purchaseSeconds: 90 },
		gameplayHost: "a",
		seats: [
			{ id: "a", name: "Anya", marker: "triangle" },
			{ id: "b", name: "Basil", marker: "circle" },
		],
		turnOrder: ["b", "a"],
		deckOrder: {
			city: content.events
				.filter(({ deck }) => deck === "city")
				.map(({ id }) => id),
			market: content.events
				.filter(({ deck }) => deck === "market")
				.map(({ id }) => id)
				.reverse(),
		},
		committedAtUtcMs: 1000,
	};
}

describe("genesis", () => {
	it("freezes validated settings, roster, order, deck permutations and compatibility", async () => {
		const input = startingGame();
		const genesis = await createGenesis(input);
		input.settings.purchaseSeconds = 17;
		input.turnOrder.reverse();

		expect(genesis.settings.purchaseSeconds).toBe(90);
		expect(genesis.turnOrder).toEqual(["b", "a"]);
		expect(genesis.compatibility).toMatchObject({
			...versions,
			mapId: "metro-market",
		});
		for (const value of [
			genesis,
			genesis.settings,
			genesis.seats,
			genesis.seats[0],
			genesis.turnOrder,
			genesis.deckOrder,
			genesis.deckOrder.city,
			genesis.deckOrder.market,
			genesis.compatibility,
		]) {
			expect(Object.isFrozen(value)).toBe(true);
		}
		const game = initialState(genesis);
		expect(game).toMatchObject({
			activeSeat: "b",
			round: 1,
			phase: "initialManagement",
			revision: 0,
		});
		expect(game.players.map(({ cash, position }) => [cash, position])).toEqual([
			[1050, 0],
			[1050, 0],
		]);
		expect(game.permits).toHaveLength(22);
		expect(
			game.permits.every(
				({ owner, stage, pledged }) =>
					owner === null && stage === 0 && !pledged,
			),
		).toBe(true);
		expect(game.decks.market).toEqual({
			draw: genesis.deckOrder.market,
			discard: [],
			inFlight: null,
		});
	});

	it("rejects invalid turn and deck permutations", async () => {
		const input = startingGame();
		await expect(
			createGenesis({ ...input, turnOrder: ["a", "a"] }),
		).rejects.toThrow("turn order");
		await expect(
			createGenesis({
				...input,
				deckOrder: { ...input.deckOrder, city: input.deckOrder.market },
			}),
		).rejects.toThrow("city deck");
	});

	it("starts only with ready seats whose IDs, names and markers are unique", async () => {
		const { seats, turnOrder, deckOrder, ...options } = startingGame();
		const order = { turnOrder, deckOrder };
		const ready = seats.map((seat) => ({ ...seat, ready: true }));
		await expect(
			startGame({ ...options, seats: ready }, order),
		).resolves.toMatchObject({ seats });
		await expect(
			startGame(
				{
					...options,
					seats: ready.map((seat) => ({
						...seat,
						ready: seat.id === "a",
					})),
				},
				order,
			),
		).rejects.toThrow("must be ready");
		await expect(
			startGame({ ...options, seats: ready.slice(0, 1) }, order),
		).rejects.toThrow("player count");
		for (const field of ["id", "name", "marker"] as const) {
			await expect(
				startGame(
					{
						...options,
						seats: ready.map((seat) => ({
							...seat,
							[field]: ready[0]?.[field],
						})),
					},
					order,
				),
			).rejects.toThrow(`unique seat ${field}`);
		}
	});

	it("freezes the inputs captured when the room starts", async () => {
		const input = startingGame();
		const creating = createGenesis(input);
		input.settings.purchaseSeconds = 1;
		input.turnOrder.reverse();
		input.deckOrder.city.reverse();
		const genesis = await creating;
		expect(genesis.settings.purchaseSeconds).toBe(90);
		expect(genesis.turnOrder).toEqual(["b", "a"]);
		expect(genesis.deckOrder.city[0]).toBe("CITY-01");
	});

	it("rejects incompatible saves separately from settings validation", async () => {
		const genesis = await createGenesis(startingGame());
		await expect(
			validateGenesis({
				...genesis,
				compatibility: { ...genesis.compatibility, rules: "0.2" },
			}),
		).rejects.toThrow("Incompatible genesis rules");
		await expect(
			validateGenesis({
				...genesis,
				settings: { ...genesis.settings, purchaseSeconds: 0 },
			}),
		).rejects.toThrow("purchaseSeconds");
	});
});
