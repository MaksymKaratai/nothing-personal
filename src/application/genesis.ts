import { z } from "zod";
import { content, contentDigest, settingsSchema, versions } from "../content";
import { isPermutation } from "../domain/decks";
import type { InitialGame, Seat } from "../domain/state";

const identity = z.string().min(1);
const seatSchema = z
	.strictObject({
		id: identity,
		name: identity.refine(
			(name) => name.trim() === name,
			"Use a trimmed player name",
		),
		marker: identity,
	})
	.readonly();

export const utcTimestampSchema = z.number().int().nonnegative();

const genesisSchema = z
	.strictObject({
		room: identity,
		gameplayHost: identity,
		settings: settingsSchema.readonly(),
		seats: z.array(seatSchema).readonly(),
		turnOrder: z.array(identity).readonly(),
		deckOrder: z
			.strictObject({
				city: z.array(identity).readonly(),
				market: z.array(identity).readonly(),
			})
			.readonly(),
		committedAtUtcMs: utcTimestampSchema,
		compatibility: z
			.strictObject({
				protocol: z.number().int().positive(),
				rules: identity,
				content: identity,
				save: z.number().int().positive(),
				mapId: identity,
				contentDigest: z.string().regex(/^[0-9a-f]{64}$/),
			})
			.readonly(),
	})
	.readonly();

export type GenesisInput = InitialGame &
	Readonly<{
		gameplayHost: string;
		committedAtUtcMs: number;
	}>;

export type LobbySetup = Omit<
	GenesisInput,
	"seats" | "turnOrder" | "deckOrder"
> &
	Readonly<{ seats: readonly (Seat & Readonly<{ ready: boolean }>)[] }>;

export type GenesisOrder = Pick<GenesisInput, "turnOrder" | "deckOrder">;

export type Genesis = GenesisInput &
	Readonly<{
		compatibility: Readonly<z.infer<typeof genesisSchema>["compatibility"]>;
	}>;

async function localCompatibility(): Promise<Genesis["compatibility"]> {
	return {
		...versions,
		mapId: content.config.mapId,
		contentDigest: await contentDigest(),
	};
}

function requirePermutation(
	actual: readonly string[],
	expected: readonly string[],
	label: string,
) {
	if (!isPermutation(actual, expected)) {
		throw new Error(
			`Genesis ${label} must contain each expected ID exactly once`,
		);
	}
}

function parseGenesis(
	value: unknown,
	expected: Genesis["compatibility"],
): Genesis {
	const genesis = genesisSchema.parse(value);
	for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
		if (genesis.compatibility[key] !== expected[key]) {
			throw new Error(`Incompatible genesis ${key}`);
		}
	}

	const { seats, gameplayHost, settings, turnOrder, deckOrder } = genesis;
	if (
		seats.length < content.config.minPlayers ||
		seats.length > settings.playerCap
	) {
		throw new Error("Genesis player count falls outside the allowed range");
	}
	for (const field of ["id", "name", "marker"] as const) {
		if (new Set(seats.map((seat) => seat[field])).size !== seats.length) {
			throw new Error(`Genesis requires unique seat ${field} values`);
		}
	}
	if (!seats.some(({ id }) => gameplayHost === id)) {
		throw new Error("Genesis gameplay host must be a seated player");
	}

	requirePermutation(
		turnOrder,
		seats.map(({ id }) => id),
		"turn order",
	);
	for (const deck of ["city", "market"] as const) {
		const ids = content.events
			.filter((card) => card.deck === deck)
			.map(({ id }) => id);
		requirePermutation(deckOrder[deck], ids, `${deck} deck`);
	}

	return genesis;
}

export async function createGenesis(input: GenesisInput): Promise<Genesis> {
	const snapshot = structuredClone(input);
	const compatibility = await localCompatibility();
	return parseGenesis({ ...snapshot, compatibility }, compatibility);
}

export async function startGame(
	setup: LobbySetup,
	order: GenesisOrder,
): Promise<Genesis> {
	const seats = setup.seats.map(({ ready, ...seat }) => {
		if (ready !== true) {
			throw new Error("All seated players must be ready to start");
		}
		return seat;
	});
	return createGenesis({ ...setup, ...order, seats });
}

export async function validateGenesis(value: unknown): Promise<Genesis> {
	return parseGenesis(value, await localCompatibility());
}
