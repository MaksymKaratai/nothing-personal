import { describe, expect, it } from "vitest";
import board from "../../content/metro-market/v0.3/data/board.json" with {
	type: "json",
};
import config from "../../content/metro-market/v0.3/data/config.json" with {
	type: "json",
};
import districts from "../../content/metro-market/v0.3/data/districts.json" with {
	type: "json",
};
import events from "../../content/metro-market/v0.3/data/events.json" with {
	type: "json",
};
import permits from "../../content/metro-market/v0.3/data/permits.json" with {
	type: "json",
};
import { inspectSVGs } from "../../scripts/check-content.ts";
import { validateArtwork } from "./art.ts";
import {
	canonical,
	content,
	contentDigest,
	defaultSettings,
	digest,
	settingsSchema,
	validateContent,
	versions,
} from "./index.ts";
import { gameplayData } from "./validate.ts";

const rawContent = { board, config, districts, events, permits };

describe("frozen settings", () => {
	it.each([
		undefined,
		null,
		"",
		"60",
		0,
		60.5,
		-1,
		3601,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		Number.MAX_SAFE_INTEGER + 1,
	])("rejects purchaseSeconds %j", (purchaseSeconds) => {
		expect(
			settingsSchema.safeParse({ ...defaultSettings, purchaseSeconds }).success,
		).toBe(false);
	});

	it.each([1, 60, 3600])("accepts purchaseSeconds %j", (purchaseSeconds) => {
		expect(
			settingsSchema.parse({ ...defaultSettings, purchaseSeconds })
				.purchaseSeconds,
		).toBe(purchaseSeconds);
	});

	it("ships defaults and accepts unlimited rounds", () => {
		expect(defaultSettings).toEqual({
			purchaseSeconds: 60,
			roundLimit: 18,
			playerCap: 6,
		});
		expect(
			settingsSchema.parse({
				...defaultSettings,
				playerCap: 2,
				roundLimit: null,
			}).roundLimit,
		).toBeNull();
		expect(Object.isFrozen(defaultSettings)).toBe(true);
		expect(
			settingsSchema.safeParse({ playerCap: 2, roundLimit: 18 }).success,
		).toBe(false);
		expect(
			settingsSchema.safeParse({ ...defaultSettings, extraRule: true }).success,
		).toBe(false);
	});

	it.each([0, 12.5, -1, "18", Number.MAX_SAFE_INTEGER + 1])(
		"rejects round limit %j",
		(roundLimit) => {
			expect(
				settingsSchema.safeParse({ ...defaultSettings, roundLimit }).success,
			).toBe(false);
		},
	);

	it.each([1, 6.5, 7, "6"])("rejects player cap %j", (playerCap) => {
		expect(
			settingsSchema.safeParse({ ...defaultSettings, playerCap }).success,
		).toBe(false);
	});
});

describe("Metro Market content", () => {
	it("loads and freezes all five inputs with separate compatibility versions", () => {
		expect(content.board).toHaveLength(30);
		expect(content.permits).toHaveLength(22);
		expect(content.districts).toHaveLength(6);
		expect(content.events).toHaveLength(20);
		expect(content.config.mapId).toBe("metro-market");
		expect(versions).toEqual({
			protocol: 1,
			rules: "0.3",
			content: "0.3",
			save: 1,
		});
		expect(Object.isFrozen(content)).toBe(true);
		expect(Object.isFrozen(content.board)).toBe(true);
		expect(Object.isFrozen(content.events[0]?.effect)).toBe(true);
	});

	it("normalizes multipliers as reduced integer ratios", () => {
		expect(content.config.creditRepayMultiplier).toEqual({
			numerator: 6,
			denominator: 5,
		});
		expect(content.config.upgradeResaleFraction).toEqual({
			numerator: 1,
			denominator: 2,
		});
		expect(content.config.districtRentMultiplier).toEqual({
			numerator: 5,
			denominator: 4,
		});
		expect(content.config.serviceRentMultiplier).toEqual([
			{ numerator: 3, denominator: 1 },
			{ numerator: 7, denominator: 1 },
		]);
		const tiny = validateContent({
			...rawContent,
			config: { ...config, districtRentMultiplier: 1e-7 },
		});
		expect(tiny.config.districtRentMultiplier).toEqual({
			numerator: 1,
			denominator: 10000000,
		});
		expect(() =>
			validateContent({
				...rawContent,
				config: { ...config, districtRentMultiplier: 1e-18 },
			}),
		).toThrow(/safe integers/);
	});

	it.each([
		{ price: -1 },
		{ price: Number.MAX_SAFE_INTEGER + 1 },
		{ creditValue: 4.5 },
		{ stageRent: [10, 20, 40] },
		{ stageRent: [9, 20, 40, 70] },
		{ kind: "utility" },
		{ tile: 3 },
	])("rejects a corrupt permit %j", (patch) => {
		const mutated = permits.map((permit) =>
			permit.id === "P01" ? { ...permit, ...patch } : permit,
		);
		expect(() =>
			validateContent({ ...rawContent, permits: mutated }),
		).toThrow();
	});

	it("rejects duplicate P01 and duplicate district/event IDs", () => {
		const duplicatePermit = permits.map((permit) =>
			permit.id === "P03" ? { ...permit, id: "P01" } : permit,
		);
		expect(() =>
			validateContent({ ...rawContent, permits: duplicatePermit }),
		).toThrow(/Duplicate permit ID P01/);

		const duplicateDistrict = districts.map((district) =>
			district.id === "harbor" ? { ...district, id: "canal" } : district,
		);
		expect(() =>
			validateContent({ ...rawContent, districts: duplicateDistrict }),
		).toThrow(/Duplicate district ID canal/);

		const duplicateEvent = events.map((event) =>
			event.id === "CITY-02" ? { ...event, id: "CITY-01" } : event,
		);
		expect(() =>
			validateContent({ ...rawContent, events: duplicateEvent }),
		).toThrow(/Duplicate event ID CITY-01/);
	});

	it("rejects out-of-order and unknown tile types", () => {
		const badIndex = board.map((tile) =>
			tile.index === 1 ? { ...tile, index: 2 } : tile,
		);
		expect(() => validateContent({ ...rawContent, board: badIndex })).toThrow(
			/Board index 1/,
		);

		const badType = board.map((tile) =>
			tile.index === 1 ? { ...tile, type: "parking" } : tile,
		);
		expect(() => validateContent({ ...rawContent, board: badType })).toThrow();
	});

	it("rejects swapping the fee at 6 and Market Pulse at 8 while preserving indices", () => {
		const swapped = board.map((tile) => {
			if (tile.index === 6)
				return {
					index: 6,
					type: "event",
					deck: "market",
					name: "Market Pulse",
				};
			if (tile.index === 8)
				return { index: 8, type: "fee", amount: 65, name: "Municipal Dues" };
			return tile;
		});
		expect(() => validateContent({ ...rawContent, board: swapped })).toThrow(
			/Board tile 6 must be fee/,
		);
	});

	it("rejects changed fee amounts and switched decks without changing type counts", () => {
		const wrongFee = board.map((tile) =>
			tile.index === 6 ? { ...tile, amount: 66 } : tile,
		);
		expect(() => validateContent({ ...rawContent, board: wrongFee })).toThrow(
			/Board tile 6 must charge 65/,
		);
		const wrongDeck = board.map((tile) => {
			if (tile.index === 2) return { ...tile, deck: "market" };
			if (tile.index === 8) return { ...tile, deck: "city" };
			return tile;
		});
		expect(() => validateContent({ ...rawContent, board: wrongDeck })).toThrow(
			/Board tile 2 must draw from the city deck/,
		);
	});

	it("rejects a fourth business even if every district reference matches", () => {
		const market = districts.find((d) => d.id === "market");
		if (!market) throw new Error("Missing Market fixture");
		expect(() =>
			validateContent({
				...rawContent,
				districts: districts.map((d) =>
					d.id === "garden"
						? { ...d, tiles: [5, 7] }
						: d.id === "market"
							? { ...d, tiles: [9, ...d.tiles] }
							: d,
				),
				board: board.map((t) =>
					t.index === 9 ? { ...t, color: market.color } : t,
				),
				permits: permits.map((p) =>
					p.tile === 9 ? { ...p, district: "market" } : p,
				),
			}),
		).toThrow(/districts/);
	});

	it("rejects broken board permit and district references", () => {
		const badPermit = board.map((tile) =>
			tile.index === 1 ? { ...tile, permit: "P30" } : tile,
		);
		expect(() => validateContent({ ...rawContent, board: badPermit })).toThrow(
			/P01 does not match board tile 1/,
		);

		const badDistrict = districts.map((district) =>
			district.id === "canal" ? { ...district, tiles: [1, 3, 4] } : district,
		);
		expect(() =>
			validateContent({ ...rawContent, districts: badDistrict }),
		).toThrow(/district canal references tile 4/);

		const duplicateTile = districts.map((district) =>
			district.id === "canal" ? { ...district, tiles: [1, 3, 3] } : district,
		);
		expect(() =>
			validateContent({ ...rawContent, districts: duplicateTile }),
		).toThrow(/Duplicate tile 3 in district canal/);
	});

	it.each([
		{ op: "receive", amount: Number.MAX_SAFE_INTEGER + 1 },
		{ op: "receive", amount: -35 },
		{ op: "pay_player", amount: 45 },
		{ op: "move_direct", index: 30, awardHub: false },
		{ op: "move_relative", steps: 0 },
		{ op: "move_relative", steps: 30 },
		{ op: "move_next_type", type: "parking" },
	])("rejects an invalid event effect %j", (effect) => {
		const mutated = events.map((event) =>
			event.id === "CITY-01" ? { ...event, effect } : event,
		);
		expect(() => validateContent({ ...rawContent, events: mutated })).toThrow();
	});

	it("rejects valid-looking card variants when their effects or copy differ from the fixtures", () => {
		const wrongSteps = events.map((event) =>
			event.id === "MARKET-06"
				? { ...event, effect: { op: "move_relative", steps: 5 } }
				: event,
		);
		expect(() =>
			validateContent({ ...rawContent, events: wrongSteps }),
		).toThrow(/Card MARKET-06 effect/);

		const wrongCopy = events.map((event) =>
			event.id === "CITY-10"
				? { ...event, text: "Collect 150 credits." }
				: event,
		);
		expect(() => validateContent({ ...rawContent, events: wrongCopy })).toThrow(
			/Card CITY-10 copy/,
		);

		const wrongDeck = events.map((event) =>
			event.id === "CITY-10" ? { ...event, deck: "market" } : event,
		);
		expect(() => validateContent({ ...rawContent, events: wrongDeck })).toThrow(
			/Card CITY-10 belongs to a different deck/,
		);
	});

	it("checks the Hub award card against the configured award and copy", () => {
		const modifiedConfig = { ...config, hubAward: 100 };
		expect(() =>
			validateContent({ ...rawContent, config: modifiedConfig }),
		).toThrow(/Card MARKET-08 effect/);
		const modifiedEvents = events.map((event) =>
			event.id === "MARKET-08"
				? {
						...event,
						effect: { op: "advance_hub", award: 100 },
						text: event.text.replace("150-credit", "100-credit"),
					}
				: event,
		);
		expect(
			validateContent({
				...rawContent,
				config: modifiedConfig,
				events: modifiedEvents,
			}).config.hubAward,
		).toBe(100);
	});
});

describe("content and state digests", () => {
	it("sorts every object's keys without reordering arrays", async () => {
		const left = { b: [{ c: true, a: null }, 4], a: "Crédit" };
		const right = { a: "Crédit", b: [{ a: null, c: true }, 4] };
		expect(canonical(left)).toBe('{"a":"Crédit","b":[{"a":null,"c":true},4]}');
		expect(await digest(left)).toBe(await digest(right));
		expect(await digest([1, 0])).not.toBe(await digest([0, 1]));
		expect(canonical({ 2: "a", 10: "b" })).toBe('{"10":"b","2":"a"}');
	});

	it("rejects unsupported values and cycles", () => {
		const cyclic: unknown[] = [];
		cyclic.push(cyclic);
		expect(() => canonical(cyclic)).toThrow(/cycles/);
		for (const invalid of [
			undefined,
			1n,
			Number.NaN,
			Number.POSITIVE_INFINITY,
			new Date(),
			[undefined],
			{ a: undefined },
		]) {
			expect(() => canonical(invalid)).toThrow(TypeError);
		}
	});

	it("uses the same SHA-256 for independently loaded content", async () => {
		const independent = validateContent(JSON.parse(JSON.stringify(rawContent)));
		expect(await contentDigest()).toBe(
			"78a4d292f73611ed01bc09feae61bf70457fa158ef45dd3e4ba227fa988bdd21",
		);
		expect(await digest(gameplayData(independent))).toBe(await contentDigest());
	});

	it("hashes changes to gameplay and policy and skips visual labels", async () => {
		const businessTiles = board.map((tile) =>
			tile.type === "business" && tile.color === "#348b9b"
				? { ...tile, color: "#348B9B" }
				: tile,
		);
		const visualDistricts = districts.map((district) =>
			district.id === "canal" ? { ...district, color: "#348B9B" } : district,
		);
		const visual = validateContent({
			...rawContent,
			board: businessTiles,
			config: { ...config, tagline: "A visual update" },
			districts: visualDistricts,
			events: events.map((event) => ({ ...event, title: `${event.title}!` })),
		});
		expect(await digest(gameplayData(visual))).toBe(await contentDigest());

		const gameplay = validateContent({
			...rawContent,
			permits: permits.map((permit) =>
				permit.id === "P01" ? { ...permit, price: 81 } : permit,
			),
		});
		const policy = validateContent({
			...rawContent,
			config: { ...config, purchaseSeconds: 90 },
		});
		expect(await digest(gameplayData(gameplay))).not.toBe(
			await contentDigest(),
		);
		expect(await digest(gameplayData(policy))).not.toBe(await contentDigest());
	});
});

describe("Metro Market artwork", () => {
	const svgOpen = '<svg xmlns="http://www.w3.org/2000/svg">';
	const svg = (body: string) => `${svgOpen}${body}</svg>`;
	const asset = (path: string) => {
		const event = content.events.find(({ id }) => path === `events/${id}.svg`);
		return svg(
			event
				? `<text>${event.deck === "city" ? "CITY NEWS" : "MARKET PULSE"}</text><text>${event.id}</text><text>${event.title}</text><text>${event.text}</text><text>METRO MARKET</text>`
				: "",
		);
	};

	it("reports missing graphics with their expected paths", async () => {
		await expect(
			validateArtwork(
				content,
				async (path) => {
					if (path === "die-20.svg") throw new Error("missing");
					return asset(path);
				},
				inspectSVGs,
			),
		).rejects.toThrow(/^Missing or unreadable graphic: die-20.svg$/);
	});

	it.each(["<svg>", `${svgOpen}<g></svg>`])(
		"rejects malformed graphic %s",
		async (broken) => {
			await expect(
				validateArtwork(
					content,
					async (path) => (path === "die-20.svg" ? broken : asset(path)),
					inspectSVGs,
				),
			).rejects.toThrow(/^Graphic is not a well-formed SVG: die-20.svg$/);
		},
	);

	it("rejects additional contradictory event text", async () => {
		await expect(
			validateArtwork(
				content,
				async (path) =>
					path === "events/CITY-01.svg"
						? asset(path).replace(
								"</svg>",
								"<text>Pay 45 credits instead.</text></svg>",
							)
						: asset(path),
				inspectSVGs,
			),
		).rejects.toThrow(/Graphic copy differs/);
	});

	it("reports an event image whose visible copy differs from JSON", async () => {
		await expect(
			validateArtwork(
				content,
				async (path) =>
					path === "events/CITY-01.svg"
						? svg(
								"<text>Library Grant</text><text>Pay 45 credits to the city.</text>",
							)
						: asset(path),
				inspectSVGs,
			),
		).rejects.toThrow(
			/^Graphic copy differs from its card: events\/CITY-01.svg$/,
		);
	});
});
