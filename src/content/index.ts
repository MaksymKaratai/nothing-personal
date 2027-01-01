import board from "../../content/metro-market/v0.3/data/board.json" with {
	type: "json",
};
import config from "../../content/metro-market/v0.3/data/config.json" with {
	type: "json",
};
import districts from "../../content/metro-market/v0.3/data/districts.json" with {
	type: "json",
};
import events from "../../content/metro-market/v0.3/data/events.json" with {
	type: "json",
};
import permits from "../../content/metro-market/v0.3/data/permits.json" with {
	type: "json",
};
import { digest } from "./canonical.ts";
import { settingsSchema } from "./schemas.ts";
import { gameplayData, validateContent } from "./validate.ts";

export { canonical, digest } from "./canonical.ts";
export {
	type Effect,
	type Permit,
	type Ratio,
	type Settings,
	settingsSchema,
	type Tile,
	versions,
} from "./schemas.ts";
export { type Content, validateContent } from "./validate.ts";

export const content = validateContent({
	board,
	config,
	districts,
	events,
	permits,
});

export const defaultSettings = settingsSchema.parse({
	purchaseSeconds: content.config.purchaseSeconds,
	roundLimit: content.config.roundLimit,
	playerCap: content.config.maxPlayers,
});

export function contentDigest(): Promise<string> {
	return digest(gameplayData(content));
}
