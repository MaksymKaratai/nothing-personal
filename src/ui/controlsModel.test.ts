import { describe, expect, it } from "vitest";
import type { TableLogEntry } from "../application/table";
import { auctionBids, parseCredits, validBid } from "./controlsModel";

describe("whole credits", () => {
	it.each(["", "-1", "+1", "0.5", "1e2", " 10", "1,000", "9007199254740992"])(
		"rejects %j",
		(input) => expect(parseCredits(input)).toBeNull(),
	);

	it("applies inclusive auction bounds", () => {
		expect(parseCredits("0")).toBe(0);
		expect(validBid("10", 10, 17)).toBe(10);
		expect(validBid("17", 10, 17)).toBe(17);
		expect(validBid("9", 10, 17)).toBeNull();
		expect(validBid("18", 10, 17)).toBeNull();
		expect(validBid("10", 10, 9)).toBeNull();
	});
});

describe("auction history", () => {
	it("retains accepted bids from the open auction in commitment order", () => {
		const bid = (
			index: number,
			bidder: string,
			amount: number,
		): TableLogEntry => ({
			index,
			actor: bidder,
			action: { kind: "bid", amount, generation: index },
			events: [{ kind: "bidAccepted", bid: { bidder, amount } }],
			committedAtUtcMs: index,
		});
		const entries: TableLogEntry[] = [
			bid(1, "a", 10),
			{
				index: 2,
				actor: "a",
				action: { kind: "declinePurchase", generation: 3 },
				events: [{ kind: "auctionOpened", permit: "P01", reason: "declined" }],
				committedAtUtcMs: 2,
			},
			bid(3, "b", 15),
			{
				index: 4,
				actor: "a",
				action: { kind: "passAuction", generation: 5 },
				events: [{ kind: "auctionPassed", seat: "a" }],
				committedAtUtcMs: 4,
			},
			bid(5, "a", 20),
		];
		expect(auctionBids(entries)).toEqual([
			{ index: 3, bidder: "b", amount: 15 },
			{ index: 5, bidder: "a", amount: 20 },
		]);
	});
});
