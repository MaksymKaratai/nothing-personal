import { content, type Tile } from "../content";

export type Movement = Readonly<{
	path: readonly number[];
	destination: number;
	hubCrossings: number;
}>;

export function isD20(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 1 &&
		value <= content.config.movement.sides
	);
}

function requireBoardIndex(position: number, boardSize: number): void {
	if (!Number.isInteger(position) || position < 0 || position >= boardSize) {
		throw new RangeError("Movement position must be an index on the board");
	}
}

function traverse(start: number, steps: number, boardSize: number): Movement {
	const path: number[] = [];
	const direction = Math.sign(steps);
	let destination = start;
	let hubCrossings = 0;
	for (let remaining = Math.abs(steps); remaining > 0; remaining--) {
		destination = (destination + direction + boardSize) % boardSize;
		path.push(destination);
		if (direction > 0 && destination === 0) {
			hubCrossings++;
		}
	}
	return { path, destination, hubCrossings };
}

export function moveRelative(start: number, steps: number): Movement {
	const boardSize = content.board.length;
	requireBoardIndex(start, boardSize);
	if (!Number.isSafeInteger(steps) || Math.abs(steps) > boardSize) {
		throw new RangeError(
			"Movement steps must be an integer within one circuit",
		);
	}
	return traverse(start, steps, boardSize);
}

export function moveNextType(
	start: number,
	type: Tile["type"],
	board: readonly Tile[] = content.board,
): Movement {
	requireBoardIndex(start, board.length);
	for (let steps = 1; steps <= board.length; steps++) {
		if (board[(start + steps) % board.length]?.type === type) {
			return traverse(start, steps, board.length);
		}
	}
	throw new RangeError(`No ${type} tile on the board`);
}

export function moveDirect(destination: number, awardHub: boolean): Movement {
	requireBoardIndex(destination, content.board.length);
	return { path: [destination], destination, hubCrossings: awardHub ? 1 : 0 };
}

export function advanceToHub(start: number): Movement {
	return moveRelative(start, content.board.length - start);
}
