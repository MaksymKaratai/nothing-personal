import { type Content, content } from "../content";
import {
	type AuctionAction,
	type AuctionEvent,
	applyAuctionEvent,
	auctionLegalActions,
	decideAuction,
	isAuctionAction,
	isAuctionEvent,
	parseAuctionAction,
	resolvePurchaseArrival,
} from "./auctions";
import {
	applyEconomyEvent,
	type EconomyEvent,
	isManagementKind,
	type ManagementAction,
	managementLegalActions,
	parseManagementAction,
	playerAccount,
	quoteManagement,
	quoteRent,
} from "./economy";
import {
	applyObligationEvent,
	type BankruptcyAction,
	bankruptcyEvents,
	type ObligationEvent,
	parseBankruptcyAction,
	settlementEvents,
} from "./obligations";
import type { Decision, GameRules, LegalAction } from "./rules";
import { scoreMatch } from "./scoring";
import type { GameState, MatchResult } from "./state";
import {
	applyTradeEvent,
	decideTrade,
	isTradeAction,
	isTradeEvent,
	parseTradeAction,
	type TradeAction,
	type TradeEvent,
	tradeLegalActions,
} from "./trades";
import {
	applyTurnEvent,
	createTurnRules,
	nextTurnEvent,
	type TurnAction,
	type TurnEvent,
} from "./turn";

export type GameAction =
	| TurnAction
	| AuctionAction
	| TradeAction
	| ManagementAction
	| BankruptcyAction;
export type MetroMarketEvent =
	| TurnEvent
	| AuctionEvent
	| TradeEvent
	| EconomyEvent
	| ObligationEvent
	| Readonly<{ kind: "matchScored"; result: MatchResult }>;

const illegalAction = { kind: "rejected", reason: "illegalAction" } as const;
const invalidOutcome = { kind: "rejected", reason: "invalidOutcome" } as const;
const wrongActor = { kind: "rejected", reason: "wrongActor" } as const;
const bankruptcy = { kind: "declareBankruptcy", confirmed: true } as const;

export function isTurnAction(action: GameAction): action is TurnAction {
	switch (action.kind) {
		case "payInspection":
		case "skipInspection":
		case "roll":
		case "endTurn":
			return true;
		default:
			return false;
	}
}

function apply(state: GameState, event: MetroMarketEvent): GameState {
	if (isAuctionEvent(event)) return applyAuctionEvent(state, event);
	if (isTradeEvent(event)) return applyTradeEvent(state, event);
	switch (event.kind) {
		case "permitManaged":
			return applyEconomyEvent(state, event);
		case "obligationSettled":
		case "playerEliminated":
			return applyObligationEvent(state, event);
		case "matchScored":
			return { ...state, result: event.result };
		default:
			return applyTurnEvent(state, event);
	}
}

export function createGameRules(
	gameContent: Content = content,
): GameRules<GameAction, MetroMarketEvent> {
	const turns = createTurnRules(gameContent);

	function finishTurnDecision(
		state: GameState,
		decision: Decision<TurnEvent>,
	): Decision<MetroMarketEvent> {
		if (decision.kind === "rejected") return decision;
		const last = decision.events.at(-1);
		if (last?.kind === "matchEnded") {
			return {
				kind: "accepted",
				events: [
					...decision.events,
					{ kind: "matchScored", result: scoreMatch(state, gameContent) },
				],
			};
		}
		if (last?.kind !== "permitArrived") return decision;

		const arrival = decision.events.reduce<GameState>(apply, state);
		const pending = last.pending;
		if (pending.kind === "purchase") {
			return {
				kind: "accepted",
				events: [
					...decision.events,
					resolvePurchaseArrival(arrival, gameContent),
				],
			};
		}
		const rent = quoteRent(
			arrival,
			pending.permit,
			pending.seat,
			pending.roll,
			gameContent,
		);
		if (!rent) throw new Error(`Missing rent for ${pending.permit}`);
		return {
			kind: "accepted",
			events: [
				...decision.events,
				...settlementEvents(arrival, {
					payer: pending.seat,
					creditor: playerAccount(rent.owner),
					amount: rent.amount,
					continuation: { nextPhase: "finalManagement", discardCard: null },
				}),
			],
		};
	}

	return {
		parseAction(value) {
			return (
				turns.parseAction(value) ??
				parseAuctionAction(value) ??
				parseTradeAction(value) ??
				parseManagementAction(value) ??
				parseBankruptcyAction(value)
			);
		},
		decide(state, intent, outcomes) {
			if (state.phase === "finished") return illegalAction;
			const { action, actor } = intent;
			if (
				!state.players.some(({ id, eliminated }) => id === actor && !eliminated)
			)
				return wrongActor;
			if (isTurnAction(action)) {
				if (state.offer && action.kind !== "endTurn") return illegalAction;
				return finishTurnDecision(
					state,
					turns.decide(state, { ...intent, action }, outcomes),
				);
			}
			if (outcomes.length > 0) return invalidOutcome;
			if (isAuctionAction(action))
				return decideAuction(state, { ...intent, action }, gameContent);
			if (isTradeAction(action))
				return decideTrade(state, { ...intent, action });
			if (action.kind === "declareBankruptcy") {
				if (action.confirmed !== true) return illegalAction;
				const events = bankruptcyEvents(state, actor);
				if (!events) return illegalAction;
				const eliminated = events.reduce<GameState>(apply, state);
				const transition = nextTurnEvent(eliminated);
				return transition.kind === "matchEnded"
					? {
							kind: "accepted",
							events: [
								...events,
								transition,
								{
									kind: "matchScored",
									result: scoreMatch(eliminated, gameContent),
								},
							],
						}
					: { kind: "accepted", events: [...events, transition] };
			}
			if (!isManagementKind(action.kind)) return illegalAction;
			const managed = quoteManagement(state, actor, action, gameContent);
			if (!managed) return illegalAction;
			const obligation = state.obligation;
			if (!obligation) return { kind: "accepted", events: [managed] };
			const afterManagement = apply(state, managed);
			const settlement = settlementEvents(afterManagement, obligation);
			return settlement[0].kind === "obligationOpened"
				? { kind: "accepted", events: [managed] }
				: { kind: "accepted", events: [managed, ...settlement] };
		},
		apply,
		legalActions(state, viewer) {
			if (
				state.phase === "finished" ||
				!state.players.some(
					({ id, eliminated }) => id === viewer && !eliminated,
				)
			)
				return [];
			const actions: LegalAction<GameAction>[] = [
				...turns
					.legalActions(state, viewer)
					.filter(({ action }) => !state.offer || action.kind === "endTurn"),
				...auctionLegalActions(state, viewer, gameContent),
				...tradeLegalActions(state, viewer),
				...managementLegalActions(state, viewer, gameContent),
			];
			if (bankruptcyEvents(state, viewer))
				actions.push({ action: bankruptcy, disabledReason: null });
			return actions;
		},
		timer: {
			forState(state) {
				const { activeSeat: actor, timerGeneration: generation } = state;
				if (state.phase === "purchase")
					return {
						actor,
						generation,
						durationMs: state.settings.purchaseSeconds * 1000,
						expiration: { kind: "expirePurchase", generation },
					};
				if (state.phase === "auction")
					return {
						actor,
						generation,
						durationMs: gameContent.config.auctionSeconds * 1000,
						expiration: { kind: "closeAuction", generation },
					};
				return null;
			},
			isExpiration(action) {
				return (
					action.kind === "expirePurchase" || action.kind === "closeAuction"
				);
			},
		},
	};
}

export const gameRules = createGameRules();
