import { describe, expect, test } from "vitest";
import { createDraft, validateLobby } from "./lobbyModel";

describe("local lobby setup", () => {
	test.each(["", "0", "-1", "90.5", "3601", "9e1", " 90 "])(
		"rejects a purchase timeout of %j",
		(purchase) => {
			const result = validateLobby({ ...createDraft(), purchase });
			expect(result.purchaseValid).toBe(false);
			expect(result.settings.success).toBe(false);
		},
	);

	test("accepts 90 seconds and unlimited rounds", () => {
		const result = validateLobby({
			...createDraft(),
			purchase: "90",
			rounds: "",
			unlimited: true,
		});
		expect(result.settings.success && result.settings.data).toEqual({
			purchaseSeconds: 90,
			roundLimit: null,
			playerCap: 6,
		});
	});

	test("rejects nicknames that only vary in case or surrounding spaces", () => {
		const draft = createDraft();
		const result = validateLobby({
			...draft,
			seats: draft.seats.map((seat, index) => ({
				...seat,
				name: index === 0 ? "Ada" : " ada ",
			})),
		});
		expect(result.seatErrors).toEqual([
			"Choose a unique player name.",
			"Choose a unique player name.",
		]);
	});

	test("rejects a seat count above the cap and repeated markers", () => {
		const draft = createDraft();
		const result = validateLobby({
			...draft,
			cap: 2,
			seats: Array.from({ length: 3 }, (_, index) => ({
				id: String(index),
				name: `Seat ${index}`,
				marker: "token-1",
				ready: true,
			})),
		});
		expect(result.countValid).toBe(false);
		expect(result.seatErrors).toEqual(Array(3).fill("Choose a unique marker."));
	});
});
