import { content } from "../content";
import { downgradeRefund, type EconomyContent, permitDetails } from "./economy";
import type { GameState, MatchResult, SeatId } from "./state";

type Score = Omit<MatchResult["rankings"][number], "rank">;

export function quoteScore(
	state: GameState,
	seat: SeatId,
	gameContent: EconomyContent = content,
): Score | null {
	const player = state.players.find(({ id }) => id === seat);
	if (!player) return null;
	if (player.eliminated)
		return {
			seat,
			eliminated: true,
			netWorth: 0,
			cash: 0,
			activeBusinesses: 0,
		};

	let netWorth = player.cash;
	let activeBusinesses = 0;
	for (const holding of state.permits) {
		if (holding.owner !== seat || holding.pledged) continue;
		const permit = permitDetails(holding.id, gameContent);
		if (!permit) throw new Error(`Missing permit ${holding.id}`);
		netWorth += permit.creditValue;
		if (permit.kind === "business") {
			activeBusinesses++;
			netWorth +=
				holding.stage * downgradeRefund(permit.upgradeCost, gameContent);
		}
	}
	return {
		seat,
		eliminated: false,
		netWorth,
		cash: player.cash,
		activeBusinesses,
	};
}

function compareScores(a: Score, b: Score): number {
	return (
		Number(a.eliminated) - Number(b.eliminated) ||
		b.netWorth - a.netWorth ||
		b.cash - a.cash ||
		b.activeBusinesses - a.activeBusinesses
	);
}

export function scoreMatch(
	state: GameState,
	gameContent: EconomyContent = content,
): MatchResult {
	const scores = state.turnOrder
		.flatMap((seat) => {
			const score = quoteScore(state, seat, gameContent);
			return score ? [score] : [];
		})
		.sort(compareScores);
	const rankings: MatchResult["rankings"][number][] = [];
	for (const [index, score] of scores.entries()) {
		const previous = rankings.at(-1);
		const rank =
			previous && compareScores(previous, score) === 0
				? previous.rank
				: index + 1;
		rankings.push({ ...score, rank });
	}
	return {
		rankings,
		winners: rankings
			.filter(({ eliminated, rank }) => !eliminated && rank === 1)
			.map(({ seat }) => seat),
	};
}
