import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
	content,
	type GameAction,
	movementStepMs,
	portfolio,
	scoreBreakdown,
	type TableLogEntry,
	type TableView,
} from "../application/table";
import type { LocalTable } from "../session/local-table";
import { Board, BoardDetails, credits, MarkerSwatch } from "./Board";
import { deckNames, dieArt, eventArt } from "./boardArt";
import { Controls } from "./Controls";
import { presentationFrames } from "./tablePresentation";

const phaseLabels: Record<TableView["phase"], string> = {
	inspection: "Inspection",
	initialManagement: "Before the roll",
	arrival: "Resolving arrival",
	permitArrival: "Resolving permit",
	purchase: "Purchase decision",
	auction: "Open auction",
	debt: "Debt resolution",
	finalManagement: "After the roll",
	finished: "Match complete",
};
const districts = new Map(
	content.districts.map((district) => [district.id, district.name]),
);

function clockText(remaining: number | null) {
	const seconds = Math.ceil((remaining ?? 0) / 1_000);
	return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function TableTimer({
	phase,
	remaining,
	paused,
}: {
	phase: TableView["phase"];
	remaining: number | null;
	paused: boolean;
}) {
	if (remaining === null) return null;
	const title = phase === "auction" ? "Auction time" : "Purchase time";
	return (
		<div className="local-clock" role="timer" aria-label={title}>
			<span>
				{title}
				{paused ? " paused" : ""}
			</span>
			<strong>{clockText(remaining)}</strong>
		</div>
	);
}

function useClock(table: LocalTable, active: boolean) {
	const [, tick] = useState(0);
	useEffect(() => {
		if (!active) return;
		const timer = setInterval(() => tick((value) => value + 1), 100);
		return () => clearInterval(timer);
	}, [active]);
	return {
		remaining: table.timerRemainingMs(),
		hostRemaining: table.hostRemainingMs(),
	};
}

function usePresentation(
	entries: readonly TableLogEntry[],
	reducedMotion: boolean,
) {
	const [frames, setFrames] = useState<ReturnType<typeof presentationFrames>>(
		[],
	);
	const processed = useRef(entries.at(-1)?.index ?? 0);
	useEffect(() => {
		const unseen = entries.filter(({ index }) => index > processed.current);
		const newest = unseen.at(-1);
		if (!newest) return;
		processed.current = newest.index;
		setFrames((previous) => [
			...previous,
			...unseen.flatMap(presentationFrames),
		]);
	}, [entries]);
	const frame = frames[0];
	useEffect(() => {
		if (frame?.kind !== "move") return;
		const time = reducedMotion
			? 0
			: Math.max(1, frame.movement.path.length - 1) * movementStepMs + 30;
		const timer = setTimeout(
			() => setFrames((current) => current.slice(1)),
			time,
		);
		return () => clearTimeout(timer);
	}, [frame, reducedMotion]);
	return { frame, advance: () => setFrames((current) => current.slice(1)) };
}

function useMotionPreference() {
	const query = "(prefers-reduced-motion: reduce)";
	const [reduced, setReduced] = useState(() => matchMedia(query).matches);
	useEffect(() => {
		const media = matchMedia(query);
		const change = () => setReduced(media.matches);
		media.addEventListener("change", change);
		return () => media.removeEventListener("change", change);
	}, []);
	return reduced;
}

export function Table({
	table,
	onLobby,
}: {
	table: LocalTable;
	onLobby: () => void;
}) {
	const snapshot = useSyncExternalStore(table.subscribe, table.getSnapshot);
	const active = table.view(snapshot.host).activeSeat;
	const [selection, selectSeat] = useState<{ viewer: string; turn: string }>({
		viewer: active,
		turn: active,
	});
	const viewer = selection.turn === active ? selection.viewer : active;
	const view = table.view(viewer);
	const [selectedTile, selectTile] = useState(
		view.players.find(({ id }) => id === active)?.position ?? 0,
	);
	const [pending, setPending] = useState(false);
	const inFlight = useRef(false);
	const seatSelect = useRef<HTMLSelectElement>(null);
	const actionsHeading = useRef<HTMLHeadingElement>(null);
	const revealHeading = useRef<HTMLHeadingElement>(null);
	const [feedback, setFeedback] = useState("");
	const systemReduced = useMotionPreference();
	const [reduce, setReduce] = useState(false);
	const reducedMotion = systemReduced || reduce;
	const timed = view.phase === "purchase" || view.phase === "auction";
	const { remaining, hostRemaining } = useClock(
		table,
		timed || Boolean(snapshot.pause),
	);
	const { frame, advance } = usePresentation(snapshot.entries, reducedMotion);
	const activeName =
		view.players.find(({ id }) => id === active)?.name ?? "Current player";
	const hostName = view.players.find(({ id }) => id === snapshot.host)?.name;
	const promptedSeat =
		view.offer?.to.seat ?? (view.phase !== "auction" ? active : null);
	const responder = view.players.find(({ id }) => id === promptedSeat);
	const canAct =
		!pending && !snapshot.pause && !snapshot.changingHost && (timed || !frame);
	const die = dieArt(view.roll);
	const activePosition = view.players.find(({ id }) => id === active)?.position;
	const previousPosition = useRef(activePosition);
	const selectedTurn = useRef(active);
	useEffect(() => {
		if (
			frame?.kind === "reveal" &&
			document.activeElement === actionsHeading.current
		) {
			revealHeading.current?.focus();
		}
	}, [frame]);
	useEffect(() => {
		if (
			activePosition !== previousPosition.current ||
			selectedTurn.current !== active
		) {
			if (activePosition !== undefined) selectTile(activePosition);
			previousPosition.current = activePosition;
			selectedTurn.current = active;
		}
	}, [active, activePosition]);

	function chooseSeat(id: string) {
		selectSeat({ viewer: id, turn: active });
		setFeedback("");
	}

	async function run(work: () => Promise<void>) {
		if (inFlight.current) return;
		inFlight.current = true;
		setPending(true);
		setFeedback("");
		try {
			await work();
		} catch {
			setFeedback("That action could not complete. Try again.");
		} finally {
			inFlight.current = false;
			setPending(false);
		}
	}

	function action(action: GameAction) {
		if (!canAct) return;
		void run(async () => {
			const reply = await table.submit(viewer, action, view.revision);
			if ("reason" in reply) {
				setFeedback(
					reply.reason === "staleRevision"
						? "The table changed before your action. Review the current decision."
						: "This action is unavailable. Review your seat and available choices.",
				);
				return;
			}
			if (reply.events.some(({ kind }) => kind === "tradeRejected"))
				setFeedback("Trade rejected.");
			if (reply.events.some(({ kind }) => kind === "bidAccepted"))
				setFeedback("Bid accepted.");
		});
	}

	function exportLog() {
		const blob = new Blob([JSON.stringify(table.redactedLog(), null, 2)], {
			type: "application/json",
		});
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement("a");
		anchor.href = url;
		anchor.download = "metro-market-match.json";
		anchor.click();
		setTimeout(() => URL.revokeObjectURL(url), 1_000);
		setFeedback("Match log exported.");
	}

	return (
		<main className="local-table">
			<header className="local-table-masthead">
				<div>
					<span className="local-edition">Nothing Personal</span>
					<h1>{content.config.mapName}</h1>
				</div>
				<div className="local-table-options">
					{!view.result && (
						<button
							className="local-button local-jump"
							type="button"
							onClick={() => {
								const target =
									snapshot.pause || (responder && promptedSeat !== viewer)
										? seatSelect.current
										: (revealHeading.current ?? actionsHeading.current);
								target?.focus();
								target?.scrollIntoView({ block: "center" });
							}}
						>
							Jump to decisions
						</button>
					)}
					<label className="local-check">
						<input
							type="checkbox"
							checked={reducedMotion}
							disabled={systemReduced}
							onChange={(event) => setReduce(event.target.checked)}
						/>{" "}
						Reduce motion
					</label>
					<details className="local-host-controls">
						<summary>Local host controls</summary>
						<p>Host · {hostName}</p>
						<button
							type="button"
							className="local-button"
							disabled={
								pending || Boolean(snapshot.pause) || view.phase === "finished"
							}
							onClick={() => void run(() => table.loseHost())}
						>
							Simulate host loss
						</button>
					</details>
				</div>
			</header>
			<div className="local-turn-strip">
				<div
					className="local-turn-actor"
					role="status"
					aria-live="polite"
					aria-atomic="true"
				>
					<span>
						Round {view.round}
						{view.settings.roundLimit === null
							? " · Unlimited"
							: ` of ${view.settings.roundLimit}`}
					</span>
					<strong>
						{view.phase === "finished"
							? "Match complete"
							: `${activeName}’s turn`}
					</strong>
				</div>
				<div
					className="local-phase"
					role="status"
					aria-live="polite"
					aria-atomic="true"
				>
					<span>Phase</span>
					<strong>{phaseLabels[view.phase]}</strong>
					{frame?.kind === "reveal" && (
						<span className="metro-visually-hidden">
							{frame.card.title}. {frame.card.text} {frame.detail}
						</span>
					)}
				</div>
				<div
					className="local-die"
					role="status"
					aria-live="polite"
					aria-atomic="true"
				>
					{die && <img src={die} alt="" width="36" height="36" />}
					<span>
						{view.roll === null
							? "Awaiting roll"
							: `Rolled ${view.roll} on a d20`}
					</span>
				</div>
				<TableTimer
					phase={view.phase}
					remaining={remaining}
					paused={Boolean(snapshot.pause)}
				/>
			</div>

			<div className="local-table-workspace">
				<div className="local-table-board">
					<Board
						view={view}
						selectedTile={selectedTile}
						onSelectTile={selectTile}
						movement={frame?.movement ?? null}
						reducedMotion={reducedMotion}
					/>
				</div>
				<aside
					className="local-table-side"
					aria-label="Table decisions and information"
				>
					{view.result ? (
						<Result view={view} onLobby={onLobby} onExport={exportLog} />
					) : (
						<>
							<section className="local-seat-card" aria-label="Pass and play">
								<label htmlFor="local-seat-switch">Play as</label>
								<select
									id="local-seat-switch"
									ref={seatSelect}
									value={viewer}
									onChange={(event) => chooseSeat(event.target.value)}
								>
									{view.players.map(({ id, name, eliminated }) => (
										<option key={id} value={id}>
											{name}
											{eliminated ? " (eliminated)" : ""}
										</option>
									))}
								</select>
								{!snapshot.pause && view.phase === "auction" && (
									<p>
										Any solvent player may bid or pass. Switch seats before
										acting.
									</p>
								)}
								{!snapshot.pause && responder && responder.id !== viewer && (
									<p>
										{responder.name} can{" "}
										{view.offer
											? "respond to the trade."
											: "make the next decision."}{" "}
										<button
											type="button"
											className="local-button"
											onClick={() => {
												chooseSeat(responder.id);
												seatSelect.current?.focus();
											}}
										>
											Play as {responder.name}
										</button>
									</p>
								)}
								<ul className="local-seat-balances" aria-label="Player cash">
									{view.players.map((player) => (
										<li
											key={player.id}
											aria-current={player.id === active ? "true" : undefined}
										>
											<MarkerSwatch marker={player.marker} />
											<span>{player.name}</span>
											<strong>{credits(player.cash)}</strong>
										</li>
									))}
								</ul>
							</section>
							{snapshot.pause && (
								<section
									className="local-pause"
									aria-labelledby="local-pause-title"
								>
									<h2 id="local-pause-title">Host disconnected</h2>
									<p>
										{hostName} is away. Gameplay and decision clocks are paused.
									</p>
									<p role="timer" aria-label="Host return time">
										Host return time <strong>{clockText(hostRemaining)}</strong>
									</p>
									{!table.canReplaceHost() && (
										<p>
											A majority is required to replace the host. Wait for{" "}
											{hostName} to return.
										</p>
									)}
									{table.canReplaceHost() && viewer !== snapshot.host && (
										<button
											type="button"
											className="local-button local-button-primary"
											disabled={
												pending || snapshot.pause.volunteers.includes(viewer)
											}
											onClick={() => void run(() => table.volunteer(viewer))}
										>
											Take host responsibility
										</button>
									)}
									{snapshot.pause.volunteers.includes(viewer) && (
										<p>You volunteered. The grace period will continue.</p>
									)}
									<button
										type="button"
										className="local-button"
										disabled={pending}
										onClick={() => void run(() => table.restoreHost())}
									>
										Restore original host
									</button>
									<button
										type="button"
										className="local-button local-button-plain"
										onClick={() => table.waitForHost()}
									>
										Wait for host
									</button>
								</section>
							)}
							{frame?.kind === "reveal" && (
								<section
									className="local-card-reveal"
									aria-labelledby="local-reveal-title"
								>
									{eventArt(frame.card.id) && (
										<img src={eventArt(frame.card.id)} alt="" />
									)}
									<div>
										<p className="local-edition">
											{deckNames[frame.card.deck]}
										</p>
										<h2
											id="local-reveal-title"
											ref={revealHeading}
											tabIndex={-1}
										>
											{frame.card.title}
										</h2>
										<p>{frame.card.text}</p>
										<p>{frame.detail}</p>
										<button
											type="button"
											className="local-button"
											onClick={() => {
												actionsHeading.current?.focus();
												advance();
											}}
										>
											Continue
										</button>
									</div>
								</section>
							)}
							<Controls
								headingRef={actionsHeading}
								view={view}
								viewer={viewer}
								selectedTile={selectedTile}
								onSelectTile={selectTile}
								pending={!canAct}
								onAction={action}
								entries={snapshot.entries}
							/>
						</>
					)}
					<p className="local-feedback" role="status">
						{feedback || snapshot.notice}
					</p>
					<SeatRoster view={view} onTile={selectTile} />
					<BoardDetails
						view={view}
						selectedTile={selectedTile}
						canManage={canAct}
					/>
				</aside>
			</div>
		</main>
	);
}

function SeatRoster({
	view,
	onTile,
}: {
	view: TableView;
	onTile: (index: number) => void;
}) {
	return (
		<details className="local-roster">
			<summary>Balances and holdings</summary>
			<ul>
				{view.turnOrder.map((id) => {
					const player = view.players.find((seat) => seat.id === id);
					if (!player) return null;
					const assets = view.permits.filter(({ owner }) => owner === id);
					const completed = portfolio(view, id).completeDistricts;
					return (
						<li key={id}>
							<header>
								<MarkerSwatch marker={player.marker} />
								<strong>{player.name}</strong>
								<span>{credits(player.cash)}</span>
							</header>
							<p>
								{player.eliminated
									? "Eliminated"
									: content.board[player.position]?.name}{" "}
								· {assets.length} permits
							</p>
							{completed.length > 0 && (
								<p>
									Active districts ·{" "}
									{completed
										.map((district) => districts.get(district))
										.join(", ")}
								</p>
							)}
							{assets.length > 0 && (
								<ul className="local-holdings">
									{assets.map((asset) => {
										const permit = content.permits.find(
											(item) => item.id === asset.id,
										);
										return (
											permit && (
												<li key={asset.id}>
													<button
														type="button"
														className="local-button local-button-plain"
														onClick={() => onTile(permit.tile)}
													>
														{permit.name}
														{asset.pledged
															? " · Pledged"
															: asset.stage > 0
																? ` · Stage ${asset.stage}`
																: ""}
													</button>
												</li>
											)
										);
									})}
								</ul>
							)}
						</li>
					);
				})}
			</ul>
		</details>
	);
}

function Result({
	view,
	onLobby,
	onExport,
}: {
	view: TableView;
	onLobby: () => void;
	onExport: () => void;
}) {
	const result = view.result;
	const heading = useRef<HTMLHeadingElement>(null);
	useEffect(() => heading.current?.focus(), []);
	if (!result) return null;
	const playerName = (seat: string) =>
		view.players.find(({ id }) => id === seat)?.name ?? seat;
	return (
		<section className="local-result" aria-labelledby="local-result-title">
			<h2 id="local-result-title" ref={heading} tabIndex={-1}>
				Final ranking
			</h2>
			<p role="status">
				{result.winners.map(playerName).join(" and ")}{" "}
				{result.winners.length === 1 ? "wins" : "share the win"}.
			</p>
			<ol className="local-rankings">
				{result.rankings.map((rank) => {
					const breakdown = scoreBreakdown(view, rank.seat);
					return (
						<li key={rank.seat} value={rank.rank}>
							<div>
								<strong>{playerName(rank.seat)}</strong>
								<span>{credits(rank.netWorth)}</span>
							</div>
							{rank.eliminated ? (
								<p>Eliminated</p>
							) : (
								<p>
									Cash {rank.cash} · Permits {breakdown.permits} · Stages{" "}
									{breakdown.stages} · {rank.activeBusinesses} active businesses
								</p>
							)}
						</li>
					);
				})}
			</ol>
			<div className="local-result-actions">
				<button type="button" className="local-button" onClick={onExport}>
					Export match log
				</button>
				<button
					type="button"
					className="local-button local-button-primary"
					onClick={onLobby}
				>
					Return to lobby
				</button>
			</div>
		</section>
	);
}
