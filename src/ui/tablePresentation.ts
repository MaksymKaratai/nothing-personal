import {
	content,
	type PublicTableEvent,
	type TableLogEntry,
} from "../application/table";

type Card = (typeof content.events)[number];
type Movement = Readonly<{ seatId: string; path: readonly number[] }>;
type Frame =
	| Readonly<{ kind: "move"; movement: Movement }>
	| Readonly<{
			kind: "reveal";
			card: Card;
			movement: Movement | null;
			detail: string;
	  }>;

export function presentationFrames(entry: TableLogEntry): Frame[] {
	const frames: Frame[] = [];
	let lastMovement: Movement | null = null;
	for (const [index, event] of entry.events.entries()) {
		if (event.kind === "moved") {
			lastMovement = { seatId: event.seat, path: [event.from, ...event.path] };
			frames.push({ kind: "move", movement: lastMovement });
		}
		if (event.kind !== "cardRevealed") continue;
		const card = content.events.find(({ id }) => id === event.card);
		if (!card) continue;
		const effects: PublicTableEvent[] = [];
		for (const next of entry.events.slice(index + 1)) {
			if (next.kind === "cardRevealed") break;
			effects.push(next);
		}
		let change = 0;
		let destination: number | null = null;
		let owed = 0;
		for (const effect of effects) {
			switch (effect.kind) {
				case "moved":
					destination = effect.destination;
					break;
				case "creditsChanged":
					change += effect.amount;
					break;
				case "obligationSettled":
					change -= effect.obligation.amount;
					break;
				case "obligationOpened":
					owed += effect.obligation.amount;
					break;
			}
		}
		const details = [
			destination === null
				? ""
				: `Moved to ${content.board[destination]?.name}.`,
			change
				? `Balance ${change > 0 ? "increased" : "decreased"} by ${Math.abs(change)} credits.`
				: "Balance unchanged.",
			owed ? `${owed} credits due.` : "",
		].filter(Boolean);
		frames.push({
			kind: "reveal",
			card,
			movement: lastMovement && {
				seatId: lastMovement.seatId,
				path: [event.tile],
			},
			detail: details.join(" "),
		});
	}
	return frames;
}
