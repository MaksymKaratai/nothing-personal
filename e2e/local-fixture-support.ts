import { startGame } from "../src/application/genesis";
import {
	content,
	defaultSettings,
	type GameAction,
	type LobbySetup,
	type TableEvent,
} from "../src/application/table";
import { LocalTable } from "../src/session/local-table";
import { createGameOutcomeSource } from "../src/session/turn-outcomes";
import { MemoryGameStore } from "../src/storage/memory";

type FixtureOptions = Readonly<{
	names: readonly string[];
	rolls: readonly number[];
	cityFirst?: string;
	marketFirst?: string;
	purchaseSeconds?: number;
	roundLimit?: number | null;
}>;

export type LocalFixtureFactory = (
	options: FixtureOptions,
) => Promise<LocalTable>;

export function openWithRolls(
	setup: LobbySetup,
	options: Omit<FixtureOptions, "names">,
	store = new MemoryGameStore<GameAction, TableEvent>(),
) {
	const rolls = [...options.rolls];
	return LocalTable.open(setup, {
		store,
		start: (input) => {
			const orderedCards = (
				deck: "city" | "market",
				first: string | undefined,
			) => {
				const ids = content.events
					.filter((event) => event.deck === deck)
					.map(({ id }) => id);
				return first ? [first, ...ids.filter((id) => id !== first)] : ids;
			};
			return startGame(input, {
				turnOrder: input.seats.map(({ id }) => id),
				deckOrder: {
					city: orderedCards("city", options.cityFirst),
					market: orderedCards("market", options.marketFirst),
				},
			});
		},
		outcomes: createGameOutcomeSource(() => {
			const roll = rolls.shift();
			if (roll === undefined)
				throw new Error("Fixture has no more supplied d20 outcomes.");
			return roll - 1;
		}),
	});
}

export const createFixture: LocalFixtureFactory = (options) =>
	openWithRolls(
		{
			room: "fixture",
			gameplayHost: "seat-1",
			committedAtUtcMs: Date.now(),
			settings: {
				purchaseSeconds:
					options.purchaseSeconds ?? defaultSettings.purchaseSeconds,
				roundLimit:
					options.roundLimit === undefined
						? defaultSettings.roundLimit
						: options.roundLimit,
				playerCap: defaultSettings.playerCap,
			},
			seats: options.names.map((name, index) => ({
				id: `seat-${index + 1}`,
				name,
				marker: `token-${index + 1}`,
				ready: true,
			})),
		},
		options,
	);
