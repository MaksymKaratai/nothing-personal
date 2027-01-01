import type { Content } from "./validate.ts";

type ReadAsset = (path: string) => Promise<string>;
type InspectSVGs = (
	sources: Record<string, string>,
) => Promise<Record<string, string | null>>;

export async function validateArtwork(
	content: Content,
	read: ReadAsset,
	inspectSVGs: InspectSVGs,
): Promise<void> {
	const numbered = (count: number, prefix: string) =>
		Array.from({ length: count }, (_, index) => `${prefix}${index + 1}.svg`);
	const assets: { path: string; copy?: string }[] = [
		{ path: "board.svg" },
		{ path: "catalog.svg" },
		...numbered(content.config.movement.sides, "die-").map((path) => ({
			path,
		})),
		...numbered(content.config.maxPlayers, "tokens/token-").map((path) => ({
			path,
		})),
		...numbered(content.config.upgradeMax, "upgrade-").map((path) => ({
			path,
		})),
		...content.permits.flatMap(({ id }) => [
			{ path: `icons/${id}.svg` },
			{ path: `permits/${id}.svg` },
		]),
		...content.events.map(({ id, deck, title, text }) => ({
			path: `events/${id}.svg`,
			copy: `${deck === "city" ? "CITY NEWS" : "MARKET PULSE"} ${id} ${title} ${text} METRO MARKET`,
		})),
	];
	const errors: string[] = [];
	const sources: Record<string, string> = {};
	for (const asset of assets) {
		try {
			sources[asset.path] = await read(asset.path);
		} catch {
			errors.push(`Missing or unreadable graphic: ${asset.path}`);
		}
	}
	const textByPath = await inspectSVGs(sources);
	for (const asset of assets) {
		if (!Object.hasOwn(sources, asset.path)) continue;
		const text = textByPath[asset.path];
		if (typeof text !== "string") {
			errors.push(`Graphic is not a well-formed SVG: ${asset.path}`);
		} else if (asset.copy !== undefined && text !== asset.copy) {
			errors.push(`Graphic copy differs from its card: ${asset.path}`);
		}
	}
	if (errors.length > 0) {
		throw new Error(errors.join("\n"));
	}
}
