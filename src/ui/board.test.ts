import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { content, defaultSettings, type TableView } from "../application/table";
import { initialState } from "../domain/state";
import { Board, BoardDetails } from "./Board";
import { dieArt, eventArt, iconArt, permitArt, tokenArt } from "./boardArt";
import {
	boardPoint,
	constrainCamera,
	markerOffset,
	nextTile,
	TILE_COUNT,
} from "./boardGeometry";

const seats = Array.from({ length: 6 }, (_, i) => ({
	id: `seat-${i}`,
	name: `Metro Market long player name number ${i}`,
	marker: `token-${i + 1}`,
}));
const first = seats[0]?.id ?? "";

function tableView(): TableView {
	return {
		...initialState({
			room: "board-tests",
			settings: defaultSettings,
			seats,
			turnOrder: seats.map(({ id }) => id),
			deckOrder: { city: [], market: [] },
		}),
		legalActions: [],
	};
}

describe("Metro Market map geometry", () => {
	test("places the Hub north and puts all tiles clockwise around the track", () => {
		expect(boardPoint(0, 1466)).toEqual({ x: 1500, y: 34 });
		expect(boardPoint(1, 1466).x).toBeGreaterThan(1500);
		expect(boardPoint(15, 1069).y).toBeCloseTo(2569);
		expect(boardPoint(29, 1069).x).toBeLessThan(1500);
		expect(nextTile(0, -1)).toBe(TILE_COUNT - 1);
		expect(nextTile(TILE_COUNT - 1, 1)).toBe(0);
	});

	test("clamps the camera and places six markers in three distinct columns and two rows", () => {
		expect(constrainCamera({ x: 20, y: 3015 }, 1)).toEqual({
			x: 1500,
			y: 1500,
		});
		expect(constrainCamera({ x: 20, y: 3015 }, 2)).toEqual({ x: 750, y: 2250 });
		const markers = Array.from({ length: 6 }, (_, i) => markerOffset(i, 6));
		expect(markers).toEqual([
			{ x: -76, y: -38 },
			{ x: 0, y: -38 },
			{ x: 76, y: -38 },
			{ x: -76, y: 38 },
			{ x: 0, y: 38 },
			{ x: 76, y: 38 },
		]);
	});

	test("includes the original art for each committed face, marker, permit and event", () => {
		expect(dieArt(null)).toBeUndefined();
		for (let value = 1; value <= 20; value += 1)
			expect(dieArt(value)).toBeTruthy();
		for (const seat of seats) expect(tokenArt(seat.marker)).toBeTruthy();
		for (const { id } of content.permits) {
			expect(iconArt(id)).toBeTruthy();
			expect(permitArt(id)).toBeTruthy();
		}
		for (const { id } of content.events) expect(eventArt(id)).toBeTruthy();
	});
});

describe("board components", () => {
	test("renders 30 spaces with the semantic list first and six distinct stacked markers", () => {
		const markup = renderToStaticMarkup(
			createElement(Board, {
				view: tableView(),
				selectedTile: 0,
				onSelectTile: () => {},
				reducedMotion: false,
			}),
		);
		expect(markup.indexOf("<ol")).toBeLessThan(
			markup.indexOf('class="metro-map-svg"'),
		);
		expect(markup.match(/data-board-tile="\d+"/gu)).toHaveLength(30);
		expect(markup.match(/data-board-cluster="0"/gu)).toHaveLength(1);
		const shapes = markup.match(/data-marker-shape="\w+"/gu);
		expect(shapes).toHaveLength(6);
		expect(new Set(shapes).size).toBe(6);
		for (const seat of seats) expect(markup).toContain(seat.name);
		expect(markup).toMatch(/aria-label="Zoom out" disabled/);
		expect(markup).not.toMatch(/aria-label="Zoom in" disabled/);
	});

	test("uses reduced motion to show only the committed marker position", () => {
		const view = tableView();
		const committed = {
			...view,
			players: view.players.map((player) => ({
				...player,
				position: player.id === first ? 3 : player.position,
			})),
		};
		const props = {
			view: committed,
			selectedTile: 3,
			onSelectTile: () => {},
			movement: { seatId: first, path: [0, 1, 2, 3] },
		};
		const animated = renderToStaticMarkup(
			createElement(Board, { ...props, reducedMotion: false }),
		);
		const still = renderToStaticMarkup(
			createElement(Board, { ...props, reducedMotion: true }),
		);
		expect(animated).not.toContain('data-board-cluster="3"');
		expect(still).toContain('data-board-cluster="3"');
	});

	test("renders authoritative current rents and the full potential schedule", () => {
		const view = tableView();
		const holdings = view.permits.map((holding) => {
			if (holding.id === "P01")
				return { ...holding, stage: 1 as const, owner: first };
			if (holding.id === "P03") return { ...holding, owner: first };
			return holding;
		});
		const render = (permits: TableView["permits"]) =>
			renderToStaticMarkup(
				createElement(BoardDetails, {
					view: { ...view, permits },
					selectedTile: 1,
				}),
			);
		const complete = render(holdings);
		expect(complete).toContain("<dt>Current rent</dt><dd>25 credits</dd>");
		expect(complete).toContain("<dt>Redemption cost</dt><dd>48 credits</dd>");
		expect(complete).toContain("<dt>Cost per stage</dt><dd>65 credits</dd>");
		expect(complete).toContain("<caption>Potential rent in credits</caption>");
		const incomplete = render(
			holdings.map((holding) => ({
				...holding,
				pledged: holding.id === "P03",
			})),
		);
		expect(incomplete).toContain("<dt>Current rent</dt><dd>20 credits</dd>");
		expect(incomplete).toContain("<dd>Incomplete district</dd>");
	});
});
