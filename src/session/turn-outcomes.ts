import {
	type Genesis,
	type LobbySetup,
	startGame,
} from "../application/genesis";
import { content } from "../content";
import { type GameAction, isTurnAction } from "../domain/game";
import type { Outcome } from "../domain/rules";
import { type TurnAction, turnRules } from "../domain/turn";
import { type ReadByte, rollD20, shuffle } from "./random";
import type { OutcomeSource } from "./session";

export function createShuffledGenesis(
	setup: LobbySetup,
	readByte?: ReadByte,
): Promise<Genesis> {
	const city = content.events
		.filter(({ deck }) => deck === "city")
		.map(({ id }) => id);
	const market = content.events
		.filter(({ deck }) => deck === "market")
		.map(({ id }) => id);
	return startGame(setup, {
		turnOrder: shuffle(
			setup.seats.map(({ id }) => id),
			readByte,
		),
		deckOrder: {
			city: shuffle(city, readByte),
			market: shuffle(market, readByte),
		},
	});
}

export function createTurnOutcomeSource(
	readByte?: ReadByte,
	rules: Pick<typeof turnRules, "plan"> = turnRules,
): OutcomeSource<TurnAction> {
	return {
		supply(state, intent) {
			const plan = rules.plan(state, intent);
			const outcomes: Outcome[] = [];
			let step = plan.next();
			while (!step.done) {
				const request = step.value;
				const outcome: Outcome =
					request.kind === "d20"
						? rollD20(readByte)
						: {
								kind: "deckShuffle",
								deck: request.deck,
								order: shuffle(request.discard, readByte),
							};
				outcomes.push(outcome);
				step = plan.next(outcome);
			}
			return outcomes;
		},
	};
}

export function createGameOutcomeSource(
	readByte?: ReadByte,
): OutcomeSource<GameAction> {
	const turns = createTurnOutcomeSource(readByte);
	return {
		supply(state, intent) {
			const { action } = intent;
			return !state.offer && isTurnAction(action)
				? turns.supply(state, { ...intent, action })
				: [];
		},
	};
}
