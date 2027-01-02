import { content, defaultSettings, settingsSchema } from "../application/table";

export type SeatDraft = Readonly<{
	id: string;
	name: string;
	marker: string;
	ready: boolean;
}>;
export type LobbyDraft = Readonly<{
	purchase: string;
	rounds: string;
	unlimited: boolean;
	cap: number;
	seats: readonly SeatDraft[];
}>;

export const markers = Array.from(
	{ length: content.config.maxPlayers },
	(_, i) => `token-${i + 1}`,
);

export function createDraft(): LobbyDraft {
	return {
		purchase: String(defaultSettings.purchaseSeconds),
		rounds: String(defaultSettings.roundLimit),
		unlimited: defaultSettings.roundLimit === null,
		cap: defaultSettings.playerCap,
		seats: [
			createSeat(markers[0] ?? "token-1"),
			createSeat(markers[1] ?? "token-2"),
		],
	};
}

export function createSeat(marker: string): SeatDraft {
	return { id: crypto.randomUUID(), name: "", marker, ready: false };
}

export function wholeNumber(value: string): number {
	return /^\d+$/u.test(value) ? Number(value) : Number.NaN;
}

export function validateLobby(draft: LobbyDraft) {
	const purchaseSeconds = wholeNumber(draft.purchase);
	const roundLimit = draft.unlimited ? null : wholeNumber(draft.rounds);
	const settings = settingsSchema.safeParse({
		purchaseSeconds,
		roundLimit,
		playerCap: draft.cap,
	});
	const names = draft.seats.map(({ name }) =>
		name.trim().normalize("NFKC").toLocaleLowerCase(),
	);
	const seatErrors = draft.seats.map((seat, index) => {
		const name = names[index];
		if (!name) return "Enter a player name.";
		if (names.filter((candidate) => candidate === name).length > 1) {
			return "Choose a unique player name.";
		}
		if (
			!markers.includes(seat.marker) ||
			draft.seats.some(
				(other) => other !== seat && other.marker === seat.marker,
			)
		) {
			return "Choose a unique marker.";
		}
		return null;
	});
	return {
		settings,
		seatErrors,
		countValid:
			draft.seats.length >= content.config.minPlayers &&
			draft.seats.length <= draft.cap,
		purchaseValid:
			Number.isSafeInteger(purchaseSeconds) &&
			purchaseSeconds >= 1 &&
			purchaseSeconds <= 3600,
		roundsValid:
			roundLimit === null ||
			(Number.isSafeInteger(roundLimit) && roundLimit > 0),
	};
}
