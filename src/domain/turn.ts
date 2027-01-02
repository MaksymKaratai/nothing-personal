import { type Content, content, type Effect, type Tile } from "../content";
import { applyDeckEvent, type DeckEvent, isPermutation } from "./decks";
import { applyBankCredit } from "./economy";
import {
	advanceToHub,
	isD20,
	type Movement,
	moveDirect,
	moveNextType,
	moveRelative,
} from "./movement";
import type { Decision, GameRules, Intent, Outcome, Rejection } from "./rules";
import type {
	Continuation,
	DeckId,
	GameState,
	Obligation,
	PendingPermit,
	Phase,
	PlayerState,
	SeatId,
} from "./state";

export type TurnAction = Readonly<{
	kind: "payInspection" | "skipInspection" | "roll" | "endTurn";
}>;

type CreditReason = "hub" | "card" | "dues" | "inspection";
type ManagementPhase = Continuation["nextPhase"];
type MovementSource =
	Readonly<{ kind: "roll" }> | Readonly<{ kind: "card"; card: string }>;

type TurnTransition =
	| Readonly<{
			kind: "turnStarted";
			seat: SeatId;
			round: number;
			phase: "inspection" | "initialManagement";
	  }>
	| Readonly<{ kind: "matchEnded"; reason: "roundLimit" | "lastSurvivor" }>;

export type TurnEvent =
	| DeckEvent
	| TurnTransition
	| Readonly<{ kind: "rolled"; seat: SeatId; value: number }>
	| (Movement &
			Readonly<{
				kind: "moved";
				seat: SeatId;
				from: number;
				source: MovementSource;
			}>)
	| Readonly<{
			kind: "creditsChanged";
			seat: SeatId;
			amount: number;
			reason: CreditReason;
	  }>
	| Readonly<{ kind: "inspectionHeld"; seat: SeatId }>
	| Readonly<{
			kind: "inspectionCleared";
			seat: SeatId;
			choice: "pay" | "skip";
	  }>
	| Readonly<{ kind: "managementOpened"; phase: ManagementPhase }>
	| Readonly<{ kind: "permitArrived"; pending: PendingPermit }>
	| Readonly<{ kind: "obligationOpened"; obligation: Obligation }>;

export type TurnOutcomeRequest =
	| Readonly<{ kind: "d20" }>
	| Readonly<{ kind: "deckShuffle"; deck: DeckId; discard: readonly string[] }>;

type TurnPlan = Generator<
	TurnOutcomeRequest,
	Decision<TurnEvent>,
	Outcome | undefined
>;
type TurnContent = Pick<Content, "board" | "config" | "events" | "permits">;
type TurnRules = GameRules<TurnAction, TurnEvent> &
	Readonly<{ plan(state: GameState, intent: Intent<TurnAction>): TurnPlan }>;

const actionsForPhase: Partial<Record<Phase, readonly TurnAction[]>> = {
	inspection: [{ kind: "payInspection" }, { kind: "skipInspection" }],
	initialManagement: [{ kind: "roll" }],
	finalManagement: [{ kind: "endTurn" }],
};

const invalidOutcome: Rejection = {
	kind: "rejected",
	reason: "invalidOutcome",
};
const finalManagement = {
	kind: "managementOpened",
	phase: "finalManagement",
} as const;

function playerAt(state: GameState, seat: SeatId): PlayerState {
	const player = state.players.find(({ id }) => id === seat);
	if (!player) throw new Error(`Missing player ${seat}`);
	return player;
}

function legalActions(state: GameState, viewer: SeatId) {
	if (viewer !== state.activeSeat || playerAt(state, viewer).eliminated)
		return [];
	return (actionsForPhase[state.phase] ?? []).map((action) => ({
		action,
		disabledReason: null,
	}));
}

function parseAction(value: unknown): TurnAction | null {
	if (
		typeof value !== "object" ||
		value === null ||
		!Object.hasOwn(value, "kind") ||
		!("kind" in value) ||
		Object.keys(value).length !== 1
	)
		return null;

	switch (value.kind) {
		case "payInspection":
		case "skipInspection":
		case "roll":
		case "endTurn":
			return { kind: value.kind };
		default:
			return null;
	}
}

export function nextTurnEvent(state: GameState): TurnTransition {
	const eligible = new Set(
		state.players.filter(({ eliminated }) => !eliminated).map(({ id }) => id),
	);
	if (eligible.size <= 1) return { kind: "matchEnded", reason: "lastSurvivor" };

	const activeIndex = state.turnOrder.indexOf(state.activeSeat);
	const following = state.turnOrder.find(
		(seat, index) => index > activeIndex && eligible.has(seat),
	);
	const round = following === undefined ? state.round + 1 : state.round;
	if (state.settings.roundLimit !== null && round > state.settings.roundLimit) {
		return { kind: "matchEnded", reason: "roundLimit" };
	}

	const seat = following ?? state.turnOrder.find((id) => eligible.has(id));
	if (seat === undefined)
		throw new Error("Turn order is missing a solvent seat");
	return {
		kind: "turnStarted",
		seat,
		round,
		phase: playerAt(state, seat).inspectionHold
			? "inspection"
			: "initialManagement",
	};
}

function updatePlayer(
	state: GameState,
	seat: SeatId,
	changes: Partial<Pick<PlayerState, "cash" | "position" | "inspectionHold">>,
): GameState {
	return {
		...state,
		players: state.players.map((player) =>
			player.id === seat ? { ...player, ...changes } : player,
		),
	};
}

export function applyTurnEvent(state: GameState, event: TurnEvent): GameState {
	switch (event.kind) {
		case "rolled":
			return {
				...state,
				roll: event.value,
				phase: "arrival",
				visitedEvents: [],
			};
		case "moved":
			return updatePlayer(state, event.seat, { position: event.destination });
		case "creditsChanged":
			return applyBankCredit(state, event.seat, event.amount);
		case "inspectionHeld":
			return updatePlayer(state, event.seat, { inspectionHold: true });
		case "inspectionCleared":
			return updatePlayer(state, event.seat, { inspectionHold: false });
		case "deckReshuffled":
		case "cardRevealed":
		case "cardDiscarded":
			return {
				...state,
				decks: {
					...state.decks,
					[event.deck]: applyDeckEvent(state.decks[event.deck], event),
				},
				visitedEvents:
					event.kind === "cardRevealed"
						? [...state.visitedEvents, event.tile]
						: state.visitedEvents,
			};
		case "managementOpened":
			return {
				...state,
				phase: event.phase,
				pendingPermit: null,
				obligation: null,
			};
		case "permitArrived":
			return {
				...state,
				phase: event.pending.kind === "purchase" ? "purchase" : "permitArrival",
				pendingPermit: event.pending,
			};
		case "obligationOpened":
			return {
				...state,
				phase: "debt",
				pendingPermit: null,
				obligation: event.obligation,
			};
		case "turnStarted":
			return {
				...state,
				activeSeat: event.seat,
				round: event.round,
				phase: event.phase,
				roll: null,
				visitedEvents: [],
				pendingPermit: null,
				obligation: null,
				offer: null,
				bidReservation: null,
			};
		case "matchEnded":
			return {
				...state,
				phase: "finished",
				pendingPermit: null,
				obligation: null,
				offer: null,
				bidReservation: null,
			};
	}
}

function moveEvents(
	player: PlayerState,
	movement: Movement,
	source: MovementSource,
	hubAward: number,
): [TurnEvent, ...TurnEvent[]] {
	const events: [TurnEvent, ...TurnEvent[]] = [
		{
			kind: "moved",
			seat: player.id,
			from: player.position,
			source,
			...movement,
		},
	];
	if (movement.hubCrossings > 0) {
		events.push({
			kind: "creditsChanged",
			seat: player.id,
			amount: movement.hubCrossings * hubAward,
			reason: "hub",
		});
	}
	return events;
}

type DiscardEvent = Extract<DeckEvent, { kind: "cardDiscarded" }>;

function chargeBank(
	player: PlayerState,
	amount: number,
	reason: CreditReason,
	nextPhase: ManagementPhase,
	discard?: DiscardEvent,
): TurnEvent[] {
	if (player.cash < amount) {
		return [
			{
				kind: "obligationOpened",
				obligation: {
					payer: player.id,
					creditor: { kind: "bank" },
					amount,
					continuation: { nextPhase, discardCard: discard?.deck ?? null },
				},
			},
		];
	}
	const events: TurnEvent[] = [];
	if (amount > 0) {
		events.push({
			kind: "creditsChanged",
			seat: player.id,
			amount: -amount,
			reason,
		});
	}
	if (discard) events.push(discard);
	events.push({ kind: "managementOpened", phase: nextPhase });
	return events;
}

function ordinaryArrival(
	state: GameState,
	player: PlayerState,
	tile: Readonly<Tile>,
	roll: number,
): TurnEvent[] {
	switch (tile.type) {
		case "fee":
			return chargeBank(player, tile.amount, "dues", "finalManagement");
		case "inspection":
			return [{ kind: "inspectionHeld", seat: player.id }, finalManagement];
		case "business":
		case "transit":
		case "service": {
			const permit = state.permits.find(({ id }) => id === tile.permit);
			if (permit === undefined)
				throw new Error(`Missing permit ${tile.permit}`);
			if (permit.pledged || permit.owner === player.id)
				return [finalManagement];
			return [
				{
					kind: "permitArrived",
					pending: {
						seat: player.id,
						permit: tile.permit,
						tile: tile.index,
						roll,
						...(permit.owner === null
							? { kind: "purchase" }
							: { kind: "rent", owner: permit.owner }),
					},
				},
			];
		}
		case "event":
		case "hub":
		case "rest":
			return [finalManagement];
	}
}

function eventEffect(
	state: GameState,
	gameContent: TurnContent,
	player: PlayerState,
	effect: Readonly<Effect>,
): number | Movement {
	const owned = state.permits.filter(({ owner }) => owner === player.id);
	const activeCount = (kind: Content["permits"][number]["kind"]) =>
		owned.filter(
			(permit) =>
				!permit.pledged &&
				gameContent.permits.some(
					({ id, kind: permitKind }) => id === permit.id && permitKind === kind,
				),
		).length;

	switch (effect.op) {
		case "receive":
			return effect.amount;
		case "pay_bank":
			return -effect.amount;
		case "receive_per_active_business":
			return activeCount("business") * effect.amount;
		case "receive_per_active_transit":
			return activeCount("transit") * effect.amount;
		case "service_rebate":
			return activeCount("service") > 0 ? effect.with : effect.without;
		case "business_support":
			return activeCount("business") < effect.threshold
				? effect.below
				: effect.otherwise;
		case "pay_per_stage":
			return -owned.reduce((sum, { stage }) => sum + stage, 0) * effect.amount;
		case "move_relative":
			return moveRelative(player.position, effect.steps);
		case "move_next_type":
			return moveNextType(player.position, effect.type, gameContent.board);
		case "move_direct":
			return moveDirect(effect.index, effect.awardHub);
		case "advance_hub":
			return advanceToHub(player.position);
	}
}

function* planRoll(
	initial: GameState,
	player: PlayerState,
	gameContent: TurnContent,
): TurnPlan {
	const outcome = yield { kind: "d20" };
	if (
		outcome?.kind !== "d20" ||
		!isD20(outcome.value) ||
		Object.keys(outcome).length !== 2
	) {
		return invalidOutcome;
	}
	const roll = outcome.value;
	const hubAward = gameContent.config.hubAward;
	const events: [TurnEvent, ...TurnEvent[]] = [
		{ kind: "rolled", seat: player.id, value: roll },
		...moveEvents(
			player,
			moveRelative(player.position, roll),
			{ kind: "roll" },
			hubAward,
		),
	];
	let state = events.reduce(applyTurnEvent, initial);
	function emit(...added: TurnEvent[]) {
		state = added.reduce(applyTurnEvent, state);
		events.push(...added);
	}

	while (true) {
		const visitor = playerAt(state, player.id);
		const tile = gameContent.board[visitor.position];
		if (!tile) throw new Error(`Missing board tile ${visitor.position}`);
		if (tile.type !== "event" || state.visitedEvents.includes(tile.index)) {
			emit(...ordinaryArrival(state, visitor, tile, roll));
			break;
		}

		const deck = tile.deck;
		const pile = state.decks[deck];
		if (pile.draw.length === 0) {
			const reshuffle = yield {
				kind: "deckShuffle",
				deck,
				discard: pile.discard,
			};
			if (
				reshuffle?.kind !== "deckShuffle" ||
				reshuffle.deck !== deck ||
				!Array.isArray(reshuffle.order) ||
				Object.keys(reshuffle).length !== 3 ||
				!isPermutation(reshuffle.order, pile.discard)
			)
				return invalidOutcome;
			emit({ kind: "deckReshuffled", deck, order: [...reshuffle.order] });
		}

		const cardId = state.decks[deck].draw[0];
		const card = gameContent.events.find(({ id }) => id === cardId);
		if (!card || card.deck !== deck)
			throw new Error(`Unknown card in the ${deck} deck`);
		emit({ kind: "cardRevealed", deck, card: card.id, tile: tile.index });
		const effect = eventEffect(state, gameContent, visitor, card.effect);
		const discard: DiscardEvent = {
			kind: "cardDiscarded",
			deck,
			card: card.id,
		};
		if (typeof effect !== "number") {
			emit(
				...moveEvents(
					visitor,
					effect,
					{ kind: "card", card: card.id },
					hubAward,
				),
				discard,
			);
			continue;
		}

		if (effect < 0) {
			emit(...chargeBank(visitor, -effect, "card", "finalManagement", discard));
		} else {
			if (effect > 0) {
				emit({
					kind: "creditsChanged",
					seat: visitor.id,
					amount: effect,
					reason: "card",
				});
			}
			emit(discard, finalManagement);
		}
		break;
	}
	return { kind: "accepted", events };
}

export function createTurnRules(gameContent: TurnContent = content): TurnRules {
	function* plan(state: GameState, intent: Intent<TurnAction>): TurnPlan {
		if (intent.actor !== state.activeSeat) {
			return { kind: "rejected", reason: "wrongActor" };
		}
		if (
			!legalActions(state, intent.actor).some(
				({ action }) => action.kind === intent.action.kind,
			)
		) {
			return { kind: "rejected", reason: "illegalAction" };
		}

		switch (intent.action.kind) {
			case "payInspection": {
				const player = playerAt(state, intent.actor);
				return {
					kind: "accepted",
					events: [
						{ kind: "inspectionCleared", seat: player.id, choice: "pay" },
						...chargeBank(
							player,
							gameContent.config.inspectionFee,
							"inspection",
							"initialManagement",
						),
					],
				};
			}
			case "skipInspection":
				return {
					kind: "accepted",
					events: [
						{ kind: "inspectionCleared", seat: intent.actor, choice: "skip" },
						finalManagement,
					],
				};
			case "roll":
				return yield* planRoll(
					state,
					playerAt(state, intent.actor),
					gameContent,
				);
			case "endTurn":
				return { kind: "accepted", events: [nextTurnEvent(state)] };
		}
	}

	return {
		parseAction,
		plan,
		decide(state, intent, outcomes) {
			const attempt = plan(state, intent);
			let cursor = 0;
			let step = attempt.next();
			while (!step.done) {
				step = attempt.next(outcomes[cursor++]);
			}
			if (step.value.kind === "accepted" && cursor !== outcomes.length) {
				return invalidOutcome;
			}
			return step.value;
		},
		apply: applyTurnEvent,
		legalActions,
	};
}

export const turnRules = createTurnRules();
