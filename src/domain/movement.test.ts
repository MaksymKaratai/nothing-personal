import { describe, expect, it } from "vitest";
import {
	advanceToHub,
	isD20,
	moveDirect,
	moveNextType,
	moveRelative,
} from "./movement";

const rolls = Array.from({ length: 20 }, (_, index) => index + 1);
const spaces = Array.from({ length: 30 }, (_, index) => index);
const rollMovements = spaces.flatMap((start) =>
	rolls.map((roll) => ({ start, roll })),
);

describe("ordinary movement", () => {
	it.each(rollMovements)(
		"moves from $start on roll $roll",
		({ start, roll }) => {
			const path = Array.from(
				{ length: roll },
				(_, step) => (start + step + 1) % 30,
			);
			expect(isD20(roll)).toBe(true);
			expect(moveRelative(start, roll)).toEqual({
				path,
				destination: (start + roll) % 30,
				hubCrossings: start + roll >= 30 ? 1 : 0,
			});
		},
	);

	it.each([0, 21, -1, 1.5, NaN, Infinity, undefined, null, "20"])(
		"rejects %s as a d20",
		(value) => {
			expect(isD20(value)).toBe(false);
		},
	);
});

describe("invalid movement", () => {
	it.each([-1, 30, 0.5, NaN, Infinity])(
		"rejects %s as a board index",
		(position) => {
			expect(() => moveRelative(position, 1)).toThrow(RangeError);
			expect(() => moveNextType(position, "transit")).toThrow(RangeError);
			expect(() => moveDirect(position, false)).toThrow(RangeError);
			expect(() => advanceToHub(position)).toThrow(RangeError);
		},
	);

	it.each([
		31,
		-31,
		1.5,
		NaN,
		Infinity,
		-Infinity,
		Number.MAX_SAFE_INTEGER + 1,
	])("rejects %s as a step count", (steps) => {
		expect(() => moveRelative(0, steps)).toThrow(RangeError);
	});
});

describe("card movement", () => {
	it("awards Hub once for the roll from 27 to 2 and zero for the return to Hub", () => {
		expect(moveRelative(27, 5)).toEqual({
			path: [28, 29, 0, 1, 2],
			destination: 2,
			hubCrossings: 1,
		});
		expect(moveRelative(2, -2)).toEqual({
			path: [1, 0],
			destination: 0,
			hubCrossings: 0,
		});
	});

	it("wraps a backward path without awarding Hub", () => {
		expect(moveRelative(1, -2)).toEqual({
			path: [0, 29],
			destination: 29,
			hubCrossings: 0,
		});
	});

	it("advances from Market Pulse to the service at 12", () => {
		expect(moveRelative(8, 4)).toEqual({
			path: [9, 10, 11, 12],
			destination: 12,
			hubCrossings: 0,
		});
	});

	it("finds the next transit from City News at 16", () => {
		expect(moveNextType(16, "transit")).toEqual({
			path: [17, 18, 19, 20, 21, 22],
			destination: 22,
			hubCrossings: 0,
		});
	});

	it("searches strictly ahead from a matching tile and wraps", () => {
		expect(moveNextType(22, "transit")).toEqual({
			path: [23, 24, 25, 26, 27, 28, 29, 0, 1, 2, 3, 4],
			destination: 4,
			hubCrossings: 1,
		});
	});

	it("teleports directly to Civic Office without a Hub award", () => {
		expect(moveDirect(10, false)).toEqual({
			path: [10],
			destination: 10,
			hubCrossings: 0,
		});
		expect(moveDirect(0, true)).toEqual({
			path: [0],
			destination: 0,
			hubCrossings: 1,
		});
	});

	it("advances to Hub with one award, even when starting at Hub", () => {
		expect(advanceToHub(24)).toEqual({
			path: [25, 26, 27, 28, 29, 0],
			destination: 0,
			hubCrossings: 1,
		});
		expect(advanceToHub(0)).toEqual({
			path: [...spaces.slice(1), 0],
			destination: 0,
			hubCrossings: 1,
		});
	});
});
