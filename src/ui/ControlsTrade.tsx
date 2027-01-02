import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import {
	type GameAction,
	previewTrade,
	type TableView,
	type TradeSide,
} from "../application/table";
import { iconArt } from "./boardArt";
import type { ControlsProps } from "./Controls";
import {
	credits,
	districtNames,
	legalFor,
	nameAt,
	parseCredits,
	permitNamed,
	type TradeTerms,
} from "./controlsModel";

type TradeProps = Pick<
	ControlsProps,
	"view" | "viewer" | "pending" | "onAction"
>;
type DraftSide = Readonly<{
	seat: string;
	cash: string;
	permits: readonly string[];
}>;
type Targets = Extract<GameAction, { kind: "proposeTrade" | "counterTrade" }>;
type Preview = ReturnType<typeof previewTrade>;

const draftSide = (side: TradeSide): DraftSide => ({
	seat: side.seat,
	cash: String(side.credits),
	permits: side.permits,
});
const emptySide = (seat: string): DraftSide => ({
	seat,
	cash: "0",
	permits: [],
});

export function TradeControls(props: TradeProps) {
	const { view, viewer } = props;
	const title = useId();
	const proposals = view.legalActions.flatMap(({ action, disabledReason }) =>
		action.kind === "proposeTrade" && !disabledReason ? [action] : [],
	);
	if (!view.offer && proposals.length === 0) return null;
	const editorKey = `${viewer}/${view.offer?.id ?? ""}/${view.offer?.revision ?? ""}`;
	return (
		<section className="np-ctl-panel" aria-labelledby={title}>
			<h3 id={title}>{view.offer ? "Open trade" : "Trade"}</h3>
			<TradePanel key={editorKey} {...props} proposals={proposals} />
		</section>
	);
}

function TradePanel({
	view,
	viewer,
	pending,
	onAction,
	proposals,
}: TradeProps & {
	proposals: readonly Extract<GameAction, { kind: "proposeTrade" }>[];
}) {
	const [editing, setEditing] = useState(false);
	const openEditor = useRef<HTMLButtonElement>(null);
	const offer = view.offer;
	const counter = legalFor(view, "counterTrade");
	const accept = legalFor(view, "acceptTrade");
	const reject = legalFor(view, "rejectTrade");
	const cancel = legalFor(view, "cancelTrade");
	const target = offer ? counter?.action : proposals[0];

	function toggleEditor() {
		setEditing(!editing);
		if (editing) openEditor.current?.focus();
	}

	return (
		<>
			{offer && (
				<>
					{viewer !== offer.to.seat && (
						<p>Waiting for {nameAt(view, offer.to.seat)} to respond.</p>
					)}
					<div className="np-ctl-trade-sides">
						<ReadSide side={offer.from} view={view} />
						<ReadSide side={offer.to} view={view} />
					</div>
					<TradePreview preview={previewTrade(view, offer)} view={view} />
				</>
			)}
			<div className="np-ctl-actions">
				{accept && (
					<button
						type="button"
						className="np-ctl-primary"
						disabled={pending || Boolean(accept.disabledReason)}
						onClick={() => onAction(accept.action)}
					>
						Accept trade
					</button>
				)}
				{reject && (
					<button
						type="button"
						disabled={pending}
						onClick={() => onAction(reject.action)}
					>
						Reject trade
					</button>
				)}
				{target && (
					<button
						type="button"
						ref={openEditor}
						aria-expanded={editing}
						disabled={pending}
						onClick={toggleEditor}
					>
						{target.kind === "counterTrade" ? "Counter trade" : "Propose trade"}
					</button>
				)}
				{cancel && (
					<button
						type="button"
						disabled={pending}
						onClick={() => onAction(cancel.action)}
					>
						Cancel offer
					</button>
				)}
			</div>
			{editing &&
				target &&
				(target.kind === "proposeTrade" || target.kind === "counterTrade") && (
					<TradeEditor
						target={target}
						recipientIds={proposals.map(({ to }) => to.seat)}
						view={view}
						pending={pending}
						onAction={onAction}
						onClose={toggleEditor}
					/>
				)}
		</>
	);
}

function ReadSide({ side, view }: { side: TradeSide; view: TableView }) {
	return (
		<div className="np-ctl-trade-side np-ctl-trade-read">
			<h4>{nameAt(view, side.seat)} gives</h4>
			<p>{credits(side.credits)}</p>
			{side.permits.length > 0 ? (
				<ul className="np-ctl-trade-permits">
					{side.permits.map((id) => (
						<li key={id}>
							<img src={iconArt(id)} alt="" />
							<span>{permitNamed(id)?.name ?? id}</span>
						</li>
					))}
				</ul>
			) : (
				<p>No permits</p>
			)}
		</div>
	);
}

function TradeEditor({
	target,
	recipientIds,
	view,
	pending,
	onAction,
	onClose,
}: {
	target: Targets;
	recipientIds: readonly string[];
	view: TableView;
	pending: boolean;
	onAction: TradeProps["onAction"];
	onClose: () => void;
}) {
	const [from, setFrom] = useState(() =>
		target.kind === "counterTrade"
			? draftSide(target.from)
			: emptySide(target.from.seat),
	);
	const [to, setTo] = useState(() =>
		target.kind === "counterTrade"
			? draftSide(target.to)
			: emptySide(target.to.seat),
	);
	const title = useRef<HTMLHeadingElement>(null);
	useEffect(() => title.current?.focus(), []);
	const countering = target.kind === "counterTrade";
	const fromCredits = parseCredits(from.cash);
	const toCredits = parseCredits(to.cash);
	const terms: TradeTerms | null =
		fromCredits === null || toCredits === null
			? null
			: {
					from: {
						seat: from.seat,
						credits: fromCredits,
						permits: from.permits,
					},
					to: { seat: to.seat, credits: toCredits, permits: to.permits },
				};
	const preview: Preview = terms
		? previewTrade(view, terms)
		: {
				valid: false,
				reason: "Enter whole credits of zero or more on both sides.",
			};

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (terms && preview.valid && !pending) onAction({ ...target, ...terms });
	}

	return (
		<form className="np-ctl-trade-editor" onSubmit={submit}>
			<h4 tabIndex={-1} ref={title}>
				{countering ? "Edit counteroffer" : "New trade offer"}
			</h4>
			{!countering && recipientIds.length > 1 && (
				<label className="np-ctl-recipient">
					Trade partner
					<select
						value={to.seat}
						disabled={pending}
						onChange={(event) => setTo(emptySide(event.currentTarget.value))}
					>
						{recipientIds.map((seat) => (
							<option key={seat} value={seat}>
								{nameAt(view, seat)}
							</option>
						))}
					</select>
				</label>
			)}
			<div className="np-ctl-trade-sides">
				<SideEditor
					view={view}
					side={from}
					onChange={setFrom}
					disabled={pending}
				/>
				<SideEditor view={view} side={to} onChange={setTo} disabled={pending} />
			</div>
			<TradePreview preview={preview} view={view} />
			<div className="np-ctl-actions">
				<button
					type="submit"
					className="np-ctl-primary"
					disabled={pending || !preview.valid}
				>
					{countering ? "Send counteroffer" : "Send trade offer"}
				</button>
				<button type="button" onClick={onClose}>
					Discard draft
				</button>
			</div>
		</form>
	);
}

function SideEditor({
	view,
	side,
	onChange,
	disabled,
}: {
	view: TableView;
	side: DraftSide;
	onChange: (side: DraftSide) => void;
	disabled: boolean;
}) {
	const id = useId();
	const player = view.players.find(({ id }) => id === side.seat);
	const cash = player?.cash ?? 0;
	const value = parseCredits(side.cash);
	const permits = view.permits.filter(
		({ owner, pledged, stage }) =>
			owner === side.seat && !pledged && stage === 0,
	);
	return (
		<fieldset className="np-ctl-trade-side" disabled={disabled}>
			<legend>{nameAt(view, side.seat)} gives</legend>
			<label className="np-ctl-trade-cash">
				<span>Credits from {nameAt(view, side.seat)}</span>
				<input
					inputMode="numeric"
					value={side.cash}
					aria-describedby={id}
					aria-invalid={value === null || value > cash}
					onChange={(event) =>
						onChange({ ...side, cash: event.currentTarget.value })
					}
				/>
			</label>
			<small id={id}>Cash on hand {credits(cash)}</small>
			{permits.length > 0 ? (
				<ul className="np-ctl-trade-permits">
					{permits.map(({ id }) => (
						<li key={id}>
							<label>
								<input
									type="checkbox"
									checked={side.permits.includes(id)}
									onChange={(event) =>
										onChange({
											...side,
											permits: event.currentTarget.checked
												? [...side.permits, id]
												: side.permits.filter((permit) => permit !== id),
										})
									}
								/>
								<img src={iconArt(id)} alt="" />
								<span>{permitNamed(id)?.name ?? id}</span>
							</label>
						</li>
					))}
				</ul>
			) : (
				<p>No eligible permits</p>
			)}
		</fieldset>
	);
}

function TradePreview({
	preview,
	view,
}: {
	preview: Preview;
	view: TableView;
}) {
	if (!preview.valid)
		return (
			<p className="np-ctl-trade-status" role="status">
				{preview.reason}
			</p>
		);
	return (
		<div className="np-ctl-preview">
			<h4>Trade preview</h4>
			<div className="np-ctl-trade-sides">
				{[preview.from, preview.to].map(
					({ seat, cashAfter, before, after }) => (
						<div key={seat}>
							<strong>{nameAt(view, seat)}</strong>
							<dl className="np-ctl-figures">
								<dt>Cash after</dt>
								<dd>{credits(cashAfter)}</dd>
								<dt>Complete districts</dt>
								<dd>
									{districtNames(before.completeDistricts)} →{" "}
									{districtNames(after.completeDistricts)}
								</dd>
								<dt>Active transit</dt>
								<dd>
									{before.activeTransit} → {after.activeTransit}
								</dd>
								<dt>Active services</dt>
								<dd>
									{before.activeServices} → {after.activeServices}
								</dd>
							</dl>
						</div>
					),
				)}
			</div>
		</div>
	);
}
