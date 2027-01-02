import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { project } from "../application/projection";
import { defaultSettings } from "../application/table";
import { gameRules } from "../domain/game";
import { initialState } from "../domain/state";
import { Controls } from "./Controls";

const seats = [
	{ id: "a", name: "Ada", marker: "token-1" },
	{ id: "b", name: "Bram", marker: "token-2" },
];

const start = initialState({
	room: "table-controls",
	settings: defaultSettings,
	seats,
	turnOrder: ["a", "b"],
	deckOrder: { city: [], market: [] },
});
const purchase = {
	...start,
	phase: "purchase",
	pendingPermit: {
		kind: "purchase",
		seat: "a",
		tile: 1,
		permit: "P01",
		roll: 1,
	},
} as const;

function render(viewer: string, pending: boolean) {
	return renderToStaticMarkup(
		createElement(Controls, {
			view: project(gameRules, purchase, viewer),
			viewer,
			selectedTile: 1,
			onSelectTile: () => {},
			pending,
			onAction: () => {},
			entries: [],
		}),
	);
}

it("shows the buyer's quoted balance and disables purchase actions while pending", () => {
	const ready = render("a", false);
	expect(ready).toContain("970 credits");
	expect(ready).not.toMatch(/<button[^>]*disabled[^>]*>Buy permit/);
	expect(ready).toMatch(/<button[^>]*>Buy permit/);
	const pending = render("a", true);
	expect(pending).toMatch(/<button[^>]*disabled[^>]*>Buy permit/);
	expect(pending).toMatch(/<button[^>]*disabled[^>]*>Decline and auction/);
});

it("shows the public purchase quote to non-buyers and leaves the decision with the buyer", () => {
	const waiting = render("b", false);
	expect(waiting).toContain("970 credits");
	expect(waiting).toContain("Waiting for Ada to decide.");
	expect(waiting).not.toContain("Buy permit");
});
