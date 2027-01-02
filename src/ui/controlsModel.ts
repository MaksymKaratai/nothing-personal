import {
	content,
	type GameAction,
	type ManagementAction,
	type TableLogEntry,
	type TableView,
} from "../application/table";

export type ActionKind = GameAction["kind"];
export type LegalAction = TableView["legalActions"][number];
export type TradeTerms = Pick<
	Extract<GameAction, { kind: "proposeTrade" }>,
	"from" | "to"
>;

const creditNumber = new Intl.NumberFormat("en");

export function credits(value: number) {
	return `${creditNumber.format(value)} credits`;
}

export function nameAt(view: TableView, seat: string) {
	return view.players.find(({ id }) => id === seat)?.name ?? seat;
}

export function permitNamed(id: string) {
	return content.permits.find((permit) => permit.id === id);
}

export function districtNames(ids: readonly string[]) {
	return (
		ids
			.map(
				(id) =>
					content.districts.find((district) => district.id === id)?.name ?? id,
			)
			.join(", ") || "None"
	);
}

export function parseCredits(input: string) {
	if (!/^[0-9]+$/u.test(input)) return null;
	const value = Number(input);
	return Number.isSafeInteger(value) ? value : null;
}

export function legalFor(view: TableView, kind: ActionKind) {
	return view.legalActions.find(({ action }) => action.kind === kind);
}

const managementLabels = {
	upgrade: "Upgrade",
	downgrade: "Sell stage",
	pledge: "Pledge",
	redeem: "Redeem",
	sellToBank: "Sell to bank",
};

export function isManagement(action: GameAction): action is ManagementAction {
	return Object.hasOwn(managementLabels, action.kind);
}

export function managementLabel(action: ManagementAction) {
	return managementLabels[action.kind];
}

export function validBid(input: string, minimum: number, maximum: number) {
	const amount = parseCredits(input);
	return amount !== null && amount >= minimum && amount <= maximum
		? amount
		: null;
}

export function auctionBids(entries: readonly TableLogEntry[]) {
	const bids = [];
	for (let index = entries.length - 1; index >= 0; index--) {
		const entry = entries[index];
		if (!entry) continue;
		for (const event of [...entry.events].reverse()) {
			if (event.kind === "auctionOpened" || event.kind === "auctionClosed")
				return bids.reverse();
			if (event.kind === "bidAccepted")
				bids.push({ ...event.bid, index: entry.index });
		}
	}
	return bids.reverse();
}
