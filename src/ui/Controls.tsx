import {
	type FormEvent,
	type ReactNode,
	type Ref,
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import {
	content,
	type GameAction,
	portfolio,
	quoteBid,
	quoteManagement,
	quotePurchase,
	type TableLogEntry,
	type TableView,
} from "../application/table";
import { iconArt } from "./boardArt";
import { TradeControls } from "./ControlsTrade";
import {
	auctionBids,
	credits,
	districtNames,
	isManagement,
	type LegalAction,
	legalFor,
	managementLabel,
	nameAt,
	permitNamed,
	validBid,
} from "./controlsModel";
import "./controls.css";

export type ControlsProps = {
	view: TableView;
	viewer: string;
	selectedTile: number;
	onSelectTile: (index: number) => void;
	pending: boolean;
	onAction: (action: GameAction) => void;
	entries: readonly TableLogEntry[];
	headingRef?: RefObject<HTMLHeadingElement | null>;
};

type DecisionProps = Pick<
	ControlsProps,
	"view" | "viewer" | "pending" | "onAction"
>;

type TimedDecisionProps = DecisionProps & { panelRef: Ref<HTMLElement> };

export function Controls({ headingRef, onAction, ...props }: ControlsProps) {
	const { view } = props;
	const title = useId();
	const ownHeading = useRef<HTMLHeadingElement>(null);
	const heading = headingRef ?? ownHeading;
	const actionRevision = useRef<number | null>(null);
	const removedFocusedPanel = useRef(false);
	const timedPanelRef = useCallback((panel: HTMLElement | null) => {
		if (!panel) return;
		// Read focus before React removes the panel from the document.
		return () => {
			removedFocusedPanel.current = panel.contains(document.activeElement);
		};
	}, []);

	useEffect(() => {
		const committedAction =
			actionRevision.current !== null &&
			actionRevision.current !== view.revision;
		if (committedAction) actionRevision.current = null;
		if (
			(committedAction || removedFocusedPanel.current) &&
			document.activeElement === document.body
		) {
			heading.current?.focus();
		}
		removedFocusedPanel.current = false;
	}, [heading, view.revision]);

	function submit(action: GameAction) {
		actionRevision.current = view.revision;
		onAction(action);
	}
	const decisionProps = { ...props, onAction: submit };
	if (view.phase === "finished") return null;

	return (
		<section className="np-controls" aria-labelledby={title}>
			<h2 className="np-ctl-title" id={title} ref={heading} tabIndex={-1}>
				Table actions
			</h2>
			{view.phase === "purchase" && (
				<Purchase {...decisionProps} panelRef={timedPanelRef} />
			)}
			{view.phase === "auction" && (
				<Auction {...decisionProps} panelRef={timedPanelRef} />
			)}
			{view.phase === "inspection" && <Inspection {...decisionProps} />}
			{view.phase === "debt" && <Debt {...decisionProps} />}
			{(view.phase === "initialManagement" ||
				view.phase === "finalManagement") && (
				<>
					<TurnControls {...decisionProps} />
					<TradeControls {...decisionProps} />
				</>
			)}
			<Holdings {...decisionProps} />
		</section>
	);
}

function Panel({
	title,
	children,
	urgent = false,
	panelRef,
}: {
	title: string;
	children: ReactNode;
	urgent?: boolean;
	panelRef?: Ref<HTMLElement>;
}) {
	const id = useId();
	return (
		<section
			aria-labelledby={id}
			className={`np-ctl-panel${urgent ? " np-ctl-urgent" : ""}`}
			ref={panelRef}
		>
			<h3 id={id}>{title}</h3>
			{children}
		</section>
	);
}

function ActionButton({
	legal,
	pending,
	onAction,
	primary = false,
	children,
}: {
	legal: LegalAction | undefined;
	pending: boolean;
	onAction: ControlsProps["onAction"];
	primary?: boolean;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			className={primary ? "np-ctl-primary" : undefined}
			disabled={pending || !legal || Boolean(legal.disabledReason)}
			onClick={() => {
				if (legal && !pending && !legal.disabledReason) onAction(legal.action);
			}}
		>
			{children}
		</button>
	);
}

function TurnControls({ view, viewer, pending, onAction }: DecisionProps) {
	const beforeRoll = view.phase === "initialManagement";
	const action = legalFor(view, beforeRoll ? "roll" : "endTurn");

	return (
		<Panel title={beforeRoll ? "Before the roll" : "After arrival"}>
			{view.activeSeat === viewer ? (
				<>
					{view.offer && beforeRoll && (
						<p>Resolve the open trade before rolling.</p>
					)}
					{view.offer && !beforeRoll && (
						<p>Ending the turn cancels the open trade.</p>
					)}
					<div className="np-ctl-actions">
						<ActionButton
							legal={action}
							pending={pending}
							onAction={onAction}
							primary
						>
							{beforeRoll ? "Roll d20" : "End turn"}
						</ActionButton>
					</div>
				</>
			) : (
				<p>{nameAt(view, view.activeSeat)} is taking their turn.</p>
			)}
		</Panel>
	);
}

function Inspection({ view, viewer, pending, onAction }: DecisionProps) {
	const payer = view.players.find(({ id }) => id === view.activeSeat);
	const fee = content.config.inspectionFee;
	return (
		<Panel title="Civic inspection" urgent>
			<p>
				{payer?.name} has an inspection hold. Pay to clear it and roll, or skip
				movement this turn and continue managing permits.
			</p>
			{payer && payer.cash < fee && (
				<p>Paying opens debt resolution before the roll.</p>
			)}
			{viewer === view.activeSeat && (
				<div className="np-ctl-actions">
					<ActionButton
						legal={legalFor(view, "payInspection")}
						pending={pending}
						onAction={onAction}
						primary
					>
						Pay {credits(fee)}
					</ActionButton>
					<ActionButton
						legal={legalFor(view, "skipInspection")}
						pending={pending}
						onAction={onAction}
					>
						Skip movement
					</ActionButton>
				</div>
			)}
		</Panel>
	);
}

function Purchase({
	view,
	viewer,
	pending,
	onAction,
	panelRef,
}: TimedDecisionProps) {
	const quote = quotePurchase(view);
	const permit = quote && permitNamed(quote.permit);
	if (!quote || !permit) return null;
	const buy = legalFor(view, "buyPermit");
	return (
		<Panel title="Purchase offer" urgent panelRef={panelRef}>
			<div className="np-ctl-asset-prompt">
				<img src={iconArt(permit.id)} alt="" />
				<div>
					<h4>{permit.name}</h4>
					<dl className="np-ctl-figures">
						<dt>Price</dt>
						<dd>{credits(quote.price)}</dd>
						<dt>Cash after buying</dt>
						<dd>{credits(quote.cashAfter)}</dd>
					</dl>
				</div>
			</div>
			<p>Declining or running out of time opens an auction.</p>
			{quote.seat === viewer ? (
				<div className="np-ctl-actions">
					<ActionButton
						legal={buy}
						pending={pending}
						onAction={onAction}
						primary
					>
						Buy permit
					</ActionButton>
					<ActionButton
						legal={legalFor(view, "declinePurchase")}
						pending={pending}
						onAction={onAction}
					>
						Decline and auction
					</ActionButton>
					{buy?.disabledReason && <p>{buy.disabledReason}</p>}
				</div>
			) : (
				<p>Waiting for {nameAt(view, quote.seat)} to decide.</p>
			)}
		</Panel>
	);
}

function Auction({
	view,
	viewer,
	pending,
	onAction,
	entries,
	panelRef,
}: TimedDecisionProps & Pick<ControlsProps, "entries">) {
	const permit = permitNamed(view.pendingPermit?.permit ?? "");
	const history = auctionBids(entries);
	const leading = view.bidReservation;
	const bid = legalFor(view, "bid");
	const pass = legalFor(view, "passAuction");
	const quote = quoteBid(view, viewer);
	const reserved = leading?.bidder === viewer ? leading.amount : 0;
	if (!permit) return null;

	return (
		<Panel title="Live auction" urgent panelRef={panelRef}>
			<div className="np-ctl-asset-prompt">
				<img src={iconArt(permit.id)} alt="" />
				<div>
					<h4>{permit.name}</h4>
					<dl className="np-ctl-figures">
						<dt>High bid</dt>
						<dd aria-live="polite">
							{leading
								? `${credits(leading.amount)} · ${nameAt(view, leading.bidder)}`
								: "No bids yet"}
						</dd>
						{quote && (
							<>
								<dt>Cash available to bid</dt>
								<dd>{credits(quote.availableCash)}</dd>
								<dt>Your reserved cash</dt>
								<dd>{credits(reserved)}</dd>
							</>
						)}
					</dl>
				</div>
			</div>
			{quote && bid?.action.kind === "bid" && (
				<BidForm
					key={viewer}
					action={bid.action}
					maximum={quote.availableCash}
					pending={pending}
					onAction={onAction}
				/>
			)}
			<div className="np-ctl-actions">
				{pass && (
					<ActionButton legal={pass} pending={pending} onAction={onAction}>
						Pass
					</ActionButton>
				)}
				{pass && <p>You can bid again after passing.</p>}
			</div>
			<h4>Bid history</h4>
			{history.length === 0 ? (
				<p>No accepted bids.</p>
			) : (
				<ol className="np-ctl-bids">
					{history.map(({ bidder, amount, index }) => (
						<li key={index}>
							<span>{nameAt(view, bidder)}</span>{" "}
							<strong>{credits(amount)}</strong>
						</li>
					))}
				</ol>
			)}
		</Panel>
	);
}

function BidForm({
	action,
	maximum,
	pending,
	onAction,
}: {
	action: Extract<GameAction, { kind: "bid" }>;
	maximum: number;
	pending: boolean;
	onAction: DecisionProps["onAction"];
}) {
	const minimum = action.amount;
	const [input, setInput] = useState("");
	const description = useId();
	const amount = validBid(input, minimum, maximum);
	const available = minimum <= maximum;

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (amount !== null && !pending) {
			onAction({ ...action, amount });
			setInput("");
		}
	}

	return (
		<form className="np-ctl-bid-form" onSubmit={submit}>
			<p id={description} role="status">
				{available
					? `Enter a whole amount from ${credits(minimum)} to ${credits(maximum)}.`
					: `The minimum bid is ${credits(minimum)}. You have insufficient cash.`}
			</p>
			<div className="np-ctl-actions">
				<button
					type="button"
					className="np-ctl-primary"
					disabled={pending || !available}
					onClick={() => {
						onAction(action);
						setInput("");
					}}
				>
					Bid {credits(minimum)}
				</button>
				<button
					type="button"
					disabled={
						pending || minimum + content.config.auctionIncrement > maximum
					}
					onClick={() => {
						onAction({
							...action,
							amount: minimum + content.config.auctionIncrement,
						});
						setInput("");
					}}
				>
					Bid {credits(minimum + content.config.auctionIncrement)}
				</button>
			</div>
			<div className="np-ctl-bid-input">
				<label>
					Bid amount
					<input
						inputMode="numeric"
						value={input}
						onChange={(event) => setInput(event.currentTarget.value)}
						disabled={pending || !available}
						aria-describedby={description}
						aria-invalid={input !== "" && amount === null}
					/>
				</label>
				<button type="submit" disabled={pending || amount === null}>
					Place bid
				</button>
			</div>
		</form>
	);
}

function Debt({ view, viewer, pending, onAction }: DecisionProps) {
	const debt = view.obligation;
	if (!debt) return null;
	const payer = view.players.find(({ id }) => id === debt.payer);
	const creditor =
		debt.creditor.kind === "bank"
			? "The bank"
			: nameAt(view, debt.creditor.seat);
	const shortfall = Math.max(debt.amount - (payer?.cash ?? 0), 0);
	const bankruptcy = legalFor(view, "declareBankruptcy");
	return (
		<Panel title="Debt resolution" urgent>
			<p>
				{payer?.name} must raise funds. The debt is paid automatically when cash
				covers the amount due.
			</p>
			<dl className="np-ctl-figures">
				<dt>Creditor</dt>
				<dd>{creditor}</dd>
				<dt>Total due</dt>
				<dd>{credits(debt.amount)}</dd>
				<dt>Cash on hand</dt>
				<dd>{credits(payer?.cash ?? 0)}</dd>
				<dt>Shortfall</dt>
				<dd className="np-ctl-shortfall">{credits(shortfall)}</dd>
			</dl>
			{viewer === debt.payer && (
				<>
					<p>
						Use the options under Your permits to sell a stage, pledge a permit
						or sell a permit to the bank.
					</p>
					{bankruptcy && (
						<Bankruptcy
							legal={bankruptcy}
							pending={pending}
							onAction={onAction}
						/>
					)}
				</>
			)}
		</Panel>
	);
}

function Bankruptcy({
	legal,
	pending,
	onAction,
}: {
	legal: LegalAction;
	pending: boolean;
	onAction: DecisionProps["onAction"];
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const trigger = useRef<HTMLButtonElement>(null);
	const title = useId();
	const description = useId();
	return (
		<div className="np-ctl-actions">
			<button
				type="button"
				className="np-ctl-danger"
				disabled={pending}
				ref={trigger}
				onClick={() => dialog.current?.showModal()}
			>
				Declare bankruptcy
			</button>
			<dialog
				ref={dialog}
				onClose={() => trigger.current?.focus()}
				className="np-ctl-dialog"
				aria-labelledby={title}
				aria-describedby={description}
			>
				<h4 id={title}>Confirm bankruptcy</h4>
				<p id={description}>
					Your remaining cash goes to the creditor. Your permits return to the
					bank, and you leave the match.
				</p>
				<div className="np-ctl-actions">
					<button type="button" onClick={() => dialog.current?.close()}>
						Keep playing
					</button>
					<button
						type="button"
						className="np-ctl-danger"
						disabled={pending}
						onClick={() => {
							dialog.current?.close();
							onAction(legal.action);
						}}
					>
						Confirm bankruptcy
					</button>
				</div>
			</dialog>
		</div>
	);
}

function Holdings({
	view,
	viewer,
	selectedTile,
	onSelectTile,
	pending,
	onAction,
}: ControlsProps) {
	const player = view.players.find(({ id }) => id === viewer);
	if (!player) return null;
	const assets = portfolio(view, viewer);
	const holdings = view.permits.filter(({ owner }) => owner === viewer);
	const management = view.legalActions.flatMap(({ action, disabledReason }) =>
		isManagement(action) && !disabledReason ? [action] : [],
	);
	return (
		<Panel title="Your permits">
			<h4>{player.name}</h4>
			<dl className="np-ctl-figures">
				<dt>Cash</dt>
				<dd>{credits(player.cash)}</dd>
				<dt>Complete districts</dt>
				<dd>{districtNames(assets.completeDistricts)}</dd>
				<dt>Active networks</dt>
				<dd>
					{assets.activeTransit} transit · {assets.activeServices} service
				</dd>
			</dl>
			{holdings.length === 0 ? (
				<p>No permits held.</p>
			) : (
				<ul className="np-ctl-holdings">
					{holdings.map((holding) => {
						const permit = permitNamed(holding.id);
						if (!permit) return null;
						return (
							<li
								key={holding.id}
								className={
									permit.tile === selectedTile ? "np-ctl-selected" : undefined
								}
							>
								<button
									type="button"
									className="np-ctl-holding-link"
									aria-pressed={permit.tile === selectedTile}
									onClick={() => onSelectTile(permit.tile)}
								>
									<img src={iconArt(holding.id)} alt="" />
									<span>
										<strong>{permit.name}</strong>
										<small>
											{holding.pledged
												? "Pledged · No rent"
												: permit.kind === "business"
													? `Stage ${holding.stage} · ${content.config.stageNames[holding.stage]}`
													: permit.kind === "transit"
														? "Active transit"
														: "Active service"}
										</small>
									</span>
								</button>
								{management.some(({ permit }) => permit === holding.id) && (
									<div
										id={`permit-actions-${holding.id}`}
										className="np-ctl-actions np-ctl-asset-actions"
									>
										{management
											.filter(({ permit }) => permit === holding.id)
											.map((action) => {
												const quote = quoteManagement(view, viewer, action);
												if (!quote) return null;
												const label = managementLabel(action);
												const amount = credits(Math.abs(quote.credits));
												return (
													<button
														key={action.kind}
														type="button"
														disabled={pending}
														aria-label={`${label} ${permit.name}, ${quote.credits < 0 ? "pay" : "receive"} ${amount}`}
														onClick={() => onAction(action)}
													>
														{label} {quote.credits < 0 ? "−" : "+"}
														{amount}
													</button>
												);
											})}
									</div>
								)}
							</li>
						);
					})}
				</ul>
			)}
			{view.obligation?.payer === viewer && management.length === 0 && (
				<p>No liquidation options are available.</p>
			)}
		</Panel>
	);
}
