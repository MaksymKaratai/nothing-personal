import type { Outcome } from "../domain/rules";

export type ReadByte = () => number;

const byteValues = 256;
const webCryptoByte: ReadByte = () =>
	globalThis.crypto.getRandomValues(new Uint8Array(1))[0] as number;

function randomBelow(bound: number, readByte: ReadByte): number {
	const limit = byteValues - (byteValues % bound);
	while (true) {
		const byte = readByte();
		if (!Number.isInteger(byte) || byte < 0 || byte >= byteValues) {
			throw new RangeError("Random source must return an unsigned byte");
		}
		if (byte < limit) {
			return byte % bound;
		}
	}
}

export function rollD20(
	readByte: ReadByte = webCryptoByte,
): Extract<Outcome, { kind: "d20" }> {
	return { kind: "d20", value: randomBelow(20, readByte) + 1 };
}

export function shuffle<T>(
	values: readonly T[],
	readByte: ReadByte = webCryptoByte,
): T[] {
	if (values.length > byteValues) {
		throw new RangeError("A byte-based shuffle supports at most 256 items");
	}
	const order = [...values];
	for (let index = order.length - 1; index > 0; index--) {
		const selected = randomBelow(index + 1, readByte);
		const value = order[index] as T;
		order[index] = order[selected] as T;
		order[selected] = value;
	}
	return order;
}
