export const BOARD_SIZE = 3000;
export const BOARD_CENTER = BOARD_SIZE / 2;
export const TILE_COUNT = 30;
export const TRACK_INNER = 1069;
export const TRACK_OUTER = 1466;
export const MARKER_SPACING = 76;
export const ZOOM_LEVELS = [1, 1.35, 1.8, 2.45, 3.15] as const;

export type Point = Readonly<{ x: number; y: number }>;

export function boardPoint(index: number, radius: number): Point {
	const angle = (index * 2 * Math.PI) / TILE_COUNT;
	return {
		x: BOARD_CENTER + radius * Math.sin(angle),
		y: BOARD_CENTER - radius * Math.cos(angle),
	};
}

export function tileWedge(index: number, inner: number, outer: number): string {
	const start = boardPoint(index - 0.5, outer);
	const end = boardPoint(index + 0.5, outer);
	const innerEnd = boardPoint(index + 0.5, inner);
	const innerStart = boardPoint(index - 0.5, inner);
	return `M ${start.x} ${start.y} A ${outer} ${outer} 0 0 1 ${end.x} ${end.y} L ${innerEnd.x} ${innerEnd.y} A ${inner} ${inner} 0 0 0 ${innerStart.x} ${innerStart.y} Z`;
}

export function nextTile(index: number, change: -1 | 1): number {
	return (index + change + TILE_COUNT) % TILE_COUNT;
}

export function constrainCamera(point: Point, scale: number): Point {
	const edge = BOARD_CENTER / scale;
	return {
		x: Math.max(edge, Math.min(point.x, BOARD_SIZE - edge)),
		y: Math.max(edge, Math.min(point.y, BOARD_SIZE - edge)),
	};
}

// Three markers fill the first row before the cluster expands inward.
export function markerOffset(slot: number, count: number): Point {
	const row = Math.floor(slot / 3);
	const rowSize = Math.min(3, count - row * 3);
	return {
		x: ((slot % 3) - (rowSize - 1) / 2) * MARKER_SPACING,
		y: (row - (count > 3 ? 0.5 : 0)) * MARKER_SPACING,
	};
}
