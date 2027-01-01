import { canonical } from "./canonical.ts";
import { cardFixtures } from "./card-fixtures.ts";
import { contentSchema, type ParsedContent } from "./schemas.ts";

type DeepReadonly<T> = { readonly [Key in keyof T]: DeepReadonly<T[Key]> };
export type Content = DeepReadonly<ParsedContent>;

function freeze<T>(value: T): DeepReadonly<T> {
	if (typeof value === "object" && value !== null) {
		for (const child of Object.values(value)) {
			freeze(child);
		}
		Object.freeze(value);
	}
	return value as DeepReadonly<T>;
}

function check(condition: unknown, message: string): asserts condition {
	if (!condition) {
		throw new Error(message);
	}
}

function indexById<T extends { id: string }>(
	items: T[],
	label: string,
): Map<string, T> {
	const index = new Map<string, T>();
	for (const item of items) {
		check(!index.has(item.id), `Duplicate ${label} ID ${item.id}`);
		index.set(item.id, item);
	}
	return index;
}

function validateBoard(board: ParsedContent["board"]) {
	for (const [index, tile] of board.entries()) {
		check(
			tile.index === index,
			`Board index ${index} contains tile ${tile.index}`,
		);
	}
	const fixedTiles = [
		[0, "hub"],
		[6, "fee"],
		[10, "inspection"],
		[20, "rest"],
	] as const;
	for (const [index, type] of fixedTiles) {
		check(board[index]?.type === type, `Board tile ${index} must be ${type}`);
	}
	const dues = board[6];
	check(
		dues?.type === "fee" && dues.amount === 65,
		"Board tile 6 must charge 65 credits",
	);

	const quantities = {
		hub: 1,
		inspection: 1,
		rest: 1,
		fee: 1,
		event: 4,
		business: 17,
		transit: 3,
		service: 2,
	};
	for (const [type, expected] of Object.entries(quantities)) {
		check(
			board.filter((tile) => tile.type === type).length === expected,
			`Board requires ${expected} ${type} tile(s)`,
		);
	}
	const eventTiles = [
		[2, "city"],
		[8, "market"],
		[16, "city"],
		[24, "market"],
	] as const;
	for (const [index, deck] of eventTiles) {
		const tile = board[index];
		check(
			tile?.type === "event" && tile.deck === deck,
			`Board tile ${index} must draw from the ${deck} deck`,
		);
	}
}

function validatePermits({ board, permits, districts }: ParsedContent) {
	const permitById = indexById(permits, "permit");
	const districtById = indexById(districts, "district");
	const permitTiles = new Map<number, ParsedContent["permits"][number]>();
	for (const permit of permits) {
		const tile = board[permit.tile];
		check(
			tile &&
				"permit" in tile &&
				tile.permit === permit.id &&
				tile.type === permit.kind &&
				tile.name === permit.name,
			`Permit ${permit.id} does not match board tile ${permit.tile}`,
		);
		permitTiles.set(permit.tile, permit);
		if (permit.kind === "business") {
			check(
				permit.baseRent === permit.stageRent[0],
				`Permit ${permit.id} base rent differs from stage 0`,
			);
			const district = districtById.get(permit.district);
			check(
				district?.tiles.includes(tile.index) &&
					tile.type === "business" &&
					district.color === tile.color,
				`Broken district ${permit.district} on permit ${permit.id}`,
			);
		}
	}
	for (const tile of board) {
		if ("permit" in tile) {
			check(
				permitById.get(tile.permit)?.tile === tile.index,
				`Tile ${tile.index} references missing permit ${tile.permit}`,
			);
		}
	}
	for (const district of districts) {
		const seen = new Set<number>();
		for (const tile of district.tiles) {
			check(
				!seen.has(tile),
				`Duplicate tile ${tile} in district ${district.id}`,
			);
			seen.add(tile);
			const permit = permitTiles.get(tile);
			check(
				permit?.kind === "business" && permit.district === district.id,
				`Broken district ${district.id} references tile ${tile}`,
			);
		}
	}
}

function validateCards({ board, config, events }: ParsedContent) {
	indexById(events, "event");
	const hub = board[0];
	const inspection = board[10];
	check(hub && inspection, "Board is missing the Hub or Civic Office");
	const fixtures = cardFixtures(config.hubAward, hub.name, inspection.name);
	for (const card of events) {
		check(
			card.id.startsWith(card.deck.toUpperCase()),
			`Card ${card.id} belongs to a different deck`,
		);
		if (card.effect.op === "move_next_type") {
			const target = card.effect.type;
			check(
				board.some((tile) => tile.type === target),
				`Card ${card.id} has no ${target} target`,
			);
		}
		const fixture = fixtures[card.id];
		check(fixture, `Unknown card ${card.id}`);
		const [expectedEffect, expectedText] = fixture;
		check(
			canonical(card.effect) === canonical(expectedEffect),
			`Card ${card.id} effect differs from its fixture`,
		);
		check(
			card.text === expectedText,
			`Card ${card.id} copy differs from its effect`,
		);
	}
}

export function validateContent(input: unknown): Content {
	const parsed = contentSchema.parse(input);
	validateBoard(parsed.board);
	validatePermits(parsed);
	validateCards(parsed);
	return freeze(parsed);
}

export function gameplayData({
	board,
	config,
	districts,
	events,
	permits,
}: Content) {
	const {
		title: _title,
		currency: _currency,
		tagline: _tagline,
		mapName: _mapName,
		stageNames: _stageNames,
		...policy
	} = config;
	return {
		board: board.map((tile) => {
			const { name: _name, ...gameplay } = tile;
			if (gameplay.type === "business") {
				const { color: _color, ...business } = gameplay;
				return business;
			}
			return gameplay;
		}),
		config: policy,
		districts: districts.map(({ id, tiles }) => ({ id, tiles })),
		events: events.map(({ id, deck, effect }) => ({ id, deck, effect })),
		permits: permits.map(({ name: _name, ...permit }) => permit),
	};
}
