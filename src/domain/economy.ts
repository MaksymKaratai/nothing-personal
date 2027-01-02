import { type Content, content, type Ratio } from "../content";
import type { LegalAction } from "./rules";
import type { CreditAccount, GameState, PermitState, SeatId } from "./state";

export type EconomyContent = Pick<Content, "config" | "districts" | "permits">;

export const bankAccount = { kind: "bank" } as const;

export function playerAccount(seat: SeatId): CreditAccount {
	return { kind: "player", seat };
}

export function transferCredits<
	State extends Pick<GameState, "players" | "bankFlow">,
>(state: State, from: CreditAccount, to: CreditAccount, amount: number): State {
	if (amount === 0) return state;
	return {
		...state,
		bankFlow:
			state.bankFlow +
			(to.kind === "bank" ? amount : 0) -
			(from.kind === "bank" ? amount : 0),
		players: state.players.map((player) => {
			const debit = from.kind === "player" && from.seat === player.id;
			const credit = to.kind === "player" && to.seat === player.id;
			if (debit === credit) return player;
			return { ...player, cash: player.cash + (credit ? amount : -amount) };
		}),
	};
}

export function applyBankCredit(
	state: GameState,
	seat: SeatId,
	amount: number,
): GameState {
	const player = playerAccount(seat);
	return amount < 0
		? transferCredits(state, player, bankAccount, -amount)
		: transferCredits(state, bankAccount, player, amount);
}

export function permitDetails(
	id: string,
	gameContent: EconomyContent = content,
): Content["permits"][number] | undefined {
	return gameContent.permits.find((permit) => permit.id === id);
}

export function portfolio(
	state: Pick<GameState, "permits">,
	seat: SeatId,
	gameContent: EconomyContent = content,
) {
	const activeIds = new Set(
		state.permits
			.filter(({ owner, pledged }) => owner === seat && !pledged)
			.map(({ id }) => id),
	);
	const active = gameContent.permits.filter(({ id }) => activeIds.has(id));
	const completeDistricts = gameContent.districts
		.filter(({ tiles }) =>
			tiles.every((tile) => active.some((permit) => permit.tile === tile)),
		)
		.map(({ id }) => id);
	return {
		completeDistricts,
		activeBusinesses: active.filter(({ kind }) => kind === "business").length,
		activeTransit: active.filter(({ kind }) => kind === "transit").length,
		activeServices: active.filter(({ kind }) => kind === "service").length,
	};
}

function multiplied(amount: number, ratio: Readonly<Ratio>): number {
	return (amount * ratio.numerator) / ratio.denominator;
}

export function downgradeRefund(
	upgradeCost: number,
	gameContent: EconomyContent = content,
): number {
	return Math.floor(
		multiplied(upgradeCost, gameContent.config.upgradeResaleFraction),
	);
}

export function redemptionCost(
	creditValue: number,
	gameContent: EconomyContent = content,
): number {
	return Math.ceil(
		multiplied(creditValue, gameContent.config.creditRepayMultiplier),
	);
}

export function quoteRent(
	state: Pick<GameState, "permits">,
	permitId: string,
	visitor: SeatId,
	roll: number,
	gameContent: EconomyContent = content,
): Readonly<{ owner: SeatId; amount: number }> | null {
	const holding = state.permits.find(({ id }) => id === permitId);
	const permit = permitDetails(permitId, gameContent);
	if (
		!permit ||
		!holding?.owner ||
		holding.owner === visitor ||
		holding.pledged
	) {
		return null;
	}
	const owner = holding.owner;
	const assets = portfolio(state, owner, gameContent);
	const config = gameContent.config;
	switch (permit.kind) {
		case "business": {
			const rent = permit.stageRent[holding.stage];
			return {
				owner,
				amount: assets.completeDistricts.includes(permit.district)
					? Math.floor(multiplied(rent, config.districtRentMultiplier))
					: rent,
			};
		}
		case "transit": {
			const rent = config.transitRent[assets.activeTransit - 1];
			if (rent === undefined) throw new Error("Invalid active transit count");
			return { owner, amount: rent };
		}
		case "service": {
			const rate = config.serviceRentMultiplier[assets.activeServices - 1];
			if (rate === undefined) throw new Error("Invalid active service count");
			return { owner, amount: multiplied(roll, rate) };
		}
	}
}

export type ManagementAction = Readonly<{
	kind: "upgrade" | "downgrade" | "pledge" | "redeem" | "sellToBank";
	permit: string;
}>;

export type EconomyEvent = Readonly<{
	kind: "permitManaged";
	seat: SeatId;
	operation: ManagementAction["kind"];
	permit: PermitState;
	credits: number;
}>;

const managementKinds = new Set<ManagementAction["kind"]>([
	"upgrade",
	"downgrade",
	"pledge",
	"redeem",
	"sellToBank",
]);

export function isManagementKind(
	kind: string,
): kind is ManagementAction["kind"] {
	return (managementKinds as ReadonlySet<string>).has(kind);
}

export function parseManagementAction(value: unknown): ManagementAction | null {
	return typeof value === "object" &&
		value !== null &&
		Object.keys(value).length === 2 &&
		Object.hasOwn(value, "kind") &&
		"kind" in value &&
		typeof value.kind === "string" &&
		isManagementKind(value.kind) &&
		Object.hasOwn(value, "permit") &&
		"permit" in value &&
		typeof value.permit === "string" &&
		value.permit.length > 0
		? { kind: value.kind, permit: value.permit }
		: null;
}

export function isManagementPhase(phase: GameState["phase"]): boolean {
	return phase === "initialManagement" || phase === "finalManagement";
}

export function quoteManagement(
	state: Pick<
		GameState,
		"players" | "activeSeat" | "offer" | "phase" | "permits"
	> & {
		readonly obligation: Pick<
			NonNullable<GameState["obligation"]>,
			"payer"
		> | null;
	},
	seat: SeatId,
	action: ManagementAction,
	gameContent: EconomyContent = content,
): EconomyEvent | null {
	const player = state.players.find(({ id }) => id === seat);
	if (!player || player.eliminated || state.activeSeat !== seat || state.offer)
		return null;
	const debt = state.phase === "debt" && state.obligation?.payer === seat;
	if (!debt && !isManagementPhase(state.phase)) return null;
	const holding = state.permits.find(({ id }) => id === action.permit);
	const permit = permitDetails(action.permit, gameContent);
	if (!permit || !holding || holding.owner !== seat) return null;
	const quote = (
		changes: Partial<PermitState>,
		credits: number,
	): EconomyEvent => ({
		kind: "permitManaged",
		seat,
		operation: action.kind,
		permit: { ...holding, ...changes },
		credits,
	});

	switch (action.kind) {
		case "upgrade": {
			if (
				debt ||
				permit.kind !== "business" ||
				holding.stage === gameContent.config.upgradeMax ||
				player.cash < permit.upgradeCost ||
				!portfolio(state, seat, gameContent).completeDistricts.includes(
					permit.district,
				)
			)
				return null;
			const nextStage = ([1, 2, 3] as const)[holding.stage];
			if (nextStage === undefined) return null;
			return quote({ stage: nextStage }, -permit.upgradeCost);
		}
		case "downgrade": {
			if (permit.kind !== "business" || holding.stage === 0) return null;
			const nextStage = ([0, 0, 1, 2] as const)[holding.stage];
			return quote(
				{ stage: nextStage },
				downgradeRefund(permit.upgradeCost, gameContent),
			);
		}
		case "pledge":
			return holding.pledged || holding.stage !== 0
				? null
				: quote({ pledged: true }, permit.creditValue);
		case "redeem": {
			const cost = redemptionCost(permit.creditValue, gameContent);
			return debt || !holding.pledged || player.cash < cost
				? null
				: quote({ pledged: false }, -cost);
		}
		case "sellToBank":
			return !debt || holding.pledged || holding.stage !== 0
				? null
				: quote({ owner: null }, permit.creditValue);
	}
}

export function managementLegalActions(
	state: GameState,
	viewer: SeatId,
	gameContent: EconomyContent = content,
): LegalAction<ManagementAction>[] {
	if (
		viewer !== state.activeSeat ||
		(!isManagementPhase(state.phase) && state.phase !== "debt")
	)
		return [];
	const owned = state.permits.filter(({ owner }) => owner === viewer);
	return owned.flatMap(({ id }) =>
		[...managementKinds].flatMap((kind) => {
			const action = { kind, permit: id };
			return quoteManagement(state, viewer, action, gameContent)
				? [{ action, disabledReason: null }]
				: [];
		}),
	);
}

export function applyEconomyEvent(
	state: GameState,
	event: EconomyEvent,
): GameState {
	return {
		...applyBankCredit(state, event.seat, event.credits),
		permits: state.permits.map((permit) =>
			permit.id === event.permit.id ? event.permit : permit,
		),
	};
}
