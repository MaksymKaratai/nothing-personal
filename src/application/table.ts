import { content } from "../content";
import { downgradeRefund } from "../domain/economy";
import type { GameAction, MetroMarketEvent } from "../domain/game";
import type { GameState, Seat, SeatId } from "../domain/state";
import type { GameProjection } from "./projection";
import type { Entry } from "./store";

export {
	content,
	defaultSettings,
	type Permit,
	type Settings,
	settingsSchema,
	type Tile,
} from "../content";
export { quoteBid, quotePurchase } from "../domain/auctions";
export {
	downgradeRefund,
	portfolio,
	quoteManagement,
	quoteRent,
	redemptionCost,
	type ManagementAction,
} from "../domain/economy";
export type { GameAction } from "../domain/game";
export type {
	CreditAccount,
	DeckId,
	Offer,
	PermitState,
	PlayerState,
	TradeSide,
} from "../domain/state";
export { previewTrade } from "../domain/trades";
export type { LobbySetup } from "./genesis";

export type TableView = GameProjection<GameAction>;
export type TableSeat = Seat;
export type TableAction = GameAction;
export type TableEvent = MetroMarketEvent;
type ObligationEvent = Extract<
	TableEvent,
	{ kind: "obligationOpened" | "obligationSettled" }
>;
type PrivateEvent =
	Extract<TableEvent, { kind: "deckReshuffled" }> | ObligationEvent;
export type PublicTableEvent =
	| Exclude<TableEvent, PrivateEvent>
	| Readonly<{
			kind: ObligationEvent["kind"];
			obligation: NonNullable<TableView["obligation"]>;
	  }>;

export type TableLogEntry = Readonly<{
	index: number;
	actor: SeatId;
	action: GameAction;
	events: readonly PublicTableEvent[];
	committedAtUtcMs: number;
}>;

export function tableLogEntry(
	entry: Entry<GameAction, TableEvent>,
): TableLogEntry {
	return {
		index: entry.index,
		actor: entry.intent.actor,
		action: entry.intent.action,
		events: entry.events.flatMap((event): PublicTableEvent[] => {
			switch (event.kind) {
				case "deckReshuffled":
					return [];
				case "obligationOpened":
				case "obligationSettled": {
					const { payer, creditor, amount } = event.obligation;
					return [
						{ kind: event.kind, obligation: { payer, creditor, amount } },
					];
				}
				default:
					return [event];
			}
		}),
		committedAtUtcMs: entry.committedAtUtcMs,
	};
}

export function scoreBreakdown(view: Pick<GameState, "permits">, seat: SeatId) {
	let permits = 0;
	let stages = 0;
	for (const holding of view.permits) {
		if (holding.owner !== seat || holding.pledged) continue;
		const permit = content.permits.find(({ id }) => id === holding.id);
		if (!permit) continue;
		permits += permit.creditValue;
		if (permit.kind === "business")
			stages += holding.stage * downgradeRefund(permit.upgradeCost);
	}
	return { permits, stages };
}

export const movementStepMs = 55;
