import { describe, expect, it, vi } from "vitest";
import { rollD20, shuffle } from "./random";

describe("coordinator d20", () => {
	it("maps the 240 accepted bytes to 12 of each face", () => {
		const results = new Map<number, number>();
		for (let byte = 0; byte < 240; byte++) {
			const readByte = vi.fn(() => byte);
			const { value } = rollD20(readByte);
			results.set(value, (results.get(value) ?? 0) + 1);
			expect(readByte).toHaveBeenCalledTimes(1);
		}
		expect([...results.entries()].sort(([a], [b]) => a - b)).toEqual(
			Array.from({ length: 20 }, (_, index) => [index + 1, 12]),
		);
	});

	it("retries all 16 rejected bytes and accepts 239", () => {
		let byte = 240;
		const readByte = vi.fn(() => (byte < 256 ? byte++ : 239));
		expect(rollD20(readByte)).toEqual({ kind: "d20", value: 20 });
		expect(readByte).toHaveBeenCalledTimes(17);
	});

	it.each([-1, 256, 1.5, NaN])("rejects a byte source returning %s", (byte) => {
		expect(() => rollD20(() => byte)).toThrow(RangeError);
	});
});

describe("coordinator shuffle", () => {
	it("produces all six permutations exactly once for the six accepted index pairs", () => {
		const input = Object.freeze(["a", "b", "c"]);
		const permutations: string[] = [];
		for (let first = 0; first < 3; first++) {
			for (let second = 0; second < 2; second++) {
				const readByte = vi.fn(() => second).mockReturnValueOnce(first);
				permutations.push(shuffle(input, readByte).join(""));
				expect(readByte).toHaveBeenCalledTimes(2);
			}
		}
		expect(permutations.sort()).toEqual([
			"abc",
			"acb",
			"bac",
			"bca",
			"cab",
			"cba",
		]);
		expect(input).toEqual(["a", "b", "c"]);
	});

	it("rejects bytes above the accepted range for a ten-card shuffle", () => {
		const input = Array.from({ length: 10 }, (_, index) => index);
		const readByte = vi
			.fn(() => 0)
			.mockReturnValueOnce(250)
			.mockReturnValueOnce(249);
		expect(shuffle(input, readByte)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 0, 9]);
		expect(readByte).toHaveBeenCalledTimes(10);
	});

	it("does not draw any bytes for empty and singleton shuffles", () => {
		const readByte = vi.fn(() => 0);
		const singleton = ["a"];
		expect(shuffle([], readByte)).toEqual([]);
		const result = shuffle(singleton, readByte);
		expect(result).toEqual(singleton);
		expect(result).not.toBe(singleton);
		expect(readByte).not.toHaveBeenCalled();
	});
});
