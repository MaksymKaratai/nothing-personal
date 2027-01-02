import {
	content,
	downgradeRefund,
	type PermitState,
	portfolio,
	quoteRent,
	redemptionCost,
	type TableView,
	type Tile,
} from "../application/table";
import { isManagement } from "./controlsModel";
import { iconArt, permitArt } from "./boardArt";
import { markerName, MarkerSwatch } from "./BoardMarkers";
import { credits, tileNumber } from "./boardText";

function civicEffect(tile: Tile): string {
	switch (tile.type) {
		case "hub":
			return `Collect ${credits(content.config.hubAward)} each time you cross or land on Central Hub clockwise.`;
		case "fee":
			return `Pay ${credits(tile.amount)} to the bank when you land here.`;
		case "event":
			return `Draw the next ${tile.name} card and resolve its effect.`;
		case "inspection":
			return `On your next turn, pay ${credits(content.config.inspectionFee)} to roll or skip movement. You can manage permits after either choice.`;
		case "rest":
			return "Landing here has no effect.";
		default:
			return "";
	}
}

function districtName(permit: Permit): string {
	if (permit.kind === "business") {
		return (
			content.districts.find(({ id }) => id === permit.district)?.name ??
			"Business"
		);
	}
	return permit.kind === "service" ? "Service" : "Transit";
}

function districtAmount(amount: number): number {
	const { numerator, denominator } = content.config.districtRentMultiplier;
	return Math.floor((amount * numerator) / denominator);
}

function rentDetails(view: TableView, permit: Permit) {
	// An empty visitor ID quotes the posted rent without a self-landing exemption.
	const rate = quoteRent(view, permit.id, "", 1)?.amount ?? 0;
	if (permit.kind !== "service" || rate === 0) return credits(rate);
	return `${rate} × d20${view.roll === null ? "" : ` · ${credits(rate * view.roll)} at roll ${view.roll}`}`;
}

function PotentialRent({
	permit,
	holding,
}: Readonly<{ permit: Permit; holding: PermitState | undefined }>) {
	const { config } = content;
	if (permit.kind === "business") {
		return (
			<table className="metro-rent-table">
				<caption>Potential rent in credits</caption>
				<thead>
					<tr>
						<th scope="col">Stage</th>
						<th scope="col">Standard</th>
						<th scope="col">Active district</th>
					</tr>
				</thead>
				<tbody>
					{permit.stageRent.map((amount, stage) => (
						<tr
							key={config.stageNames[stage]}
							data-current-stage={
								holding?.owner != null && holding.stage === stage
							}
						>
							<th scope="row">{config.stageNames[stage]}</th>
							<td>{amount}</td>
							<td>{districtAmount(amount)}</td>
						</tr>
					))}
				</tbody>
			</table>
		);
	}
	const rates =
		permit.kind === "transit"
			? config.transitRent.map(credits)
			: config.serviceRentMultiplier.map(
					({ numerator, denominator }) =>
						`${numerator / denominator} × arrival d20`,
				);
	return (
		<table className="metro-rent-table">
			<caption>Potential rent</caption>
			<thead>
				<tr>
					<th scope="col">Active {permit.kind} permits</th>
					<th scope="col">Rent</th>
				</tr>
			</thead>
			<tbody>
				{rates.map((rate, index) => (
					<tr key={rate}>
						<th scope="row">{index + 1}</th>
						<td>{rate}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

function PermitDetails({
	view,
	permit,
	holding,
}: Readonly<{
	view: TableView;
	permit: Permit;
	holding: PermitState | undefined;
}>) {
	const owner = view.players.find(({ id }) => id === holding?.owner);
	const network = owner && portfolio(view, owner.id);
	return (
		<>
			<dl className="metro-tile-facts">
				<div>
					<dt>Owner</dt>
					<dd>{owner?.name ?? "Unowned"}</dd>
				</div>
				{!owner && (
					<div>
						<dt>Purchase price</dt>
						<dd>{credits(permit.price)}</dd>
					</div>
				)}
				<div>
					<dt>Current rent</dt>
					<dd>{rentDetails(view, permit)}</dd>
				</div>
				{owner && holding && (
					<div>
						<dt>Permit status</dt>
						<dd>{holding.pledged ? "Pledged · lien active" : "Active"}</dd>
					</div>
				)}
				{permit.kind === "business" && owner && holding && (
					<>
						<div>
							<dt>Current stage</dt>
							<dd>
								{holding.stage} · {content.config.stageNames[holding.stage]}
							</dd>
						</div>
						<div>
							<dt>District status</dt>
							<dd>
								{network?.completeDistricts.includes(permit.district)
									? "Active district"
									: "Incomplete district"}
							</dd>
						</div>
					</>
				)}
				{permit.kind === "transit" && network && (
					<div>
						<dt>Owner’s active transit</dt>
						<dd>
							{network.activeTransit} of {content.config.transitRent.length}
						</dd>
					</div>
				)}
				{permit.kind === "service" && network && (
					<div>
						<dt>Owner’s active services</dt>
						<dd>
							{network.activeServices} of{" "}
							{content.config.serviceRentMultiplier.length}
						</dd>
					</div>
				)}
				<div>
					<dt>Secured credit</dt>
					<dd>{credits(permit.creditValue)}</dd>
				</div>
				<div>
					<dt>Redemption cost</dt>
					<dd>{credits(redemptionCost(permit.creditValue))}</dd>
				</div>
				{permit.kind === "business" && (
					<>
						<div>
							<dt>Cost per stage</dt>
							<dd>{credits(permit.upgradeCost)}</dd>
						</div>
						<div>
							<dt>Stage resale</dt>
							<dd>{credits(downgradeRefund(permit.upgradeCost))}</dd>
						</div>
					</>
				)}
			</dl>
			<PotentialRent permit={permit} holding={holding} />
		</>
	);
}

type Permit = (typeof content.permits)[number];

export function BoardDetails({
	view,
	selectedTile,
	canManage,
}: Readonly<{ view: TableView; selectedTile: number; canManage?: boolean }>) {
	const tile = content.board[selectedTile];
	if (!tile) return null;
	const permit =
		"permit" in tile
			? content.permits.find(({ id }) => id === tile.permit)
			: undefined;
	const holding = permit && view.permits.find(({ id }) => id === permit.id);
	const card = permit && permitArt(permit.id);
	const icon = permit && iconArt(permit.id);
	const occupants = view.players.filter(
		({ position, eliminated }) => !eliminated && position === selectedTile,
	);
	return (
		<section
			className="metro-tile-detail"
			id="metro-tile-details"
			aria-labelledby="metro-tile-details-title"
			tabIndex={-1}
		>
			<header className="metro-tile-header">
				<div>
					<p className="metro-tile-kicker">
						Space {tileNumber(tile.index)}
						{permit && ` · ${districtName(permit)}`}
					</p>
					<h2 id="metro-tile-details-title">{tile.name}</h2>
				</div>
				{icon && <img src={icon} alt="" width="58" height="58" />}
			</header>
			{permit ? (
				<div className="metro-tile-permit">
					{card && (
						<div className="metro-permit-portrait">
							<img src={card} alt="" />
						</div>
					)}
					<div>
						<PermitDetails view={view} permit={permit} holding={holding} />
						{canManage &&
							view.legalActions.some(
								({ action, disabledReason }) =>
									!disabledReason &&
									isManagement(action) &&
									action.permit === permit.id,
							) && (
								<button
									type="button"
									className="local-button"
									aria-controls={`permit-actions-${permit.id}`}
									onClick={() =>
										document
											.getElementById(`permit-actions-${permit.id}`)
											?.querySelector("button")
											?.focus()
									}
								>
									Manage {permit.name}
								</button>
							)}
					</div>
				</div>
			) : (
				<p className="metro-civic-effect">{civicEffect(tile)}</p>
			)}
			{occupants.length > 0 && (
				<div className="metro-tile-roster">
					<h3>Players here</h3>
					<ul
						// biome-ignore lint/a11y/noRedundantRoles: WebKit strips implicit list semantics when CSS hides native list markers.
						role="list"
					>
						{occupants.map((player) => (
							<li key={player.id}>
								<MarkerSwatch marker={player.marker} />
								<span>
									{player.name}
									<span className="metro-visually-hidden">
										, {markerName(player.marker)} marker
									</span>
								</span>
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
}
