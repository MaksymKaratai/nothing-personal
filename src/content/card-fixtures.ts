import type { Effect } from "./schemas.ts";

// Unit 04 specifies these outcomes independently of the shipped card data.
export function cardFixtures(
	hubAward: number,
	hubName: string,
	inspectionName: string,
) {
	const fixtures: Record<string, readonly [Effect, string]> = {
		"CITY-01": [
			{ op: "receive", amount: 45 },
			"Receive 45 credits from the city.",
		],
		"CITY-02": [
			{ op: "pay_bank", amount: 35 },
			"Pay 35 credits for local works.",
		],
		"CITY-03": [
			{ op: "receive_per_active_business", amount: 20 },
			"Receive 20 credits for each active business you own.",
		],
		"CITY-04": [
			{ op: "service_rebate", with: 40, without: 15 },
			"Receive 40 credits if you own an active service; otherwise receive 15.",
		],
		"CITY-05": [
			{ op: "move_relative", steps: -2 },
			"Move backward 2 spaces and resolve the destination.",
		],
		"CITY-06": [{ op: "receive", amount: 30 }, "Receive 30 credits."],
		"CITY-07": [
			{ op: "pay_per_stage", amount: 12 },
			"Pay 12 credits per upgrade stage across your businesses.",
		],
		"CITY-08": [
			{ op: "move_next_type", type: "transit" },
			"Advance to the next transit stop and resolve it.",
		],
		"CITY-09": [{ op: "pay_bank", amount: 25 }, "Pay 25 credits."],
		"CITY-10": [
			{ op: "move_direct", index: 10, awardHub: false },
			`Move directly to ${inspectionName} and resolve it; no hub award.`,
		],
		"MARKET-01": [{ op: "receive", amount: 70 }, "Receive 70 credits."],
		"MARKET-02": [{ op: "pay_bank", amount: 45 }, "Pay 45 credits."],
		"MARKET-03": [
			{ op: "receive_per_active_business", amount: 15 },
			"Receive 15 credits per active business you own.",
		],
		"MARKET-04": [
			{ op: "pay_per_stage", amount: 18 },
			"Pay 18 credits per upgrade stage you own.",
		],
		"MARKET-05": [{ op: "receive", amount: 35 }, "Receive 35 credits."],
		"MARKET-06": [
			{ op: "move_relative", steps: 4 },
			"Advance four spaces and resolve the destination.",
		],
		"MARKET-07": [{ op: "pay_bank", amount: 55 }, "Pay 55 credits."],
		"MARKET-08": [
			{ op: "advance_hub", award: hubAward },
			`Advance to ${hubName} and collect the ${hubAward}-credit circuit award exactly once.`,
		],
		"MARKET-09": [
			{ op: "receive_per_active_transit", amount: 25 },
			"Receive 25 credits per active transit permit you own.",
		],
		"MARKET-10": [
			{ op: "business_support", threshold: 3, below: 25, otherwise: 10 },
			"Receive 25 credits if you have fewer than 3 active businesses; otherwise receive 10.",
		],
	};
	return fixtures;
}
