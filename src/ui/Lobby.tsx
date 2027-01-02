import { type FormEvent, useState } from "react";
import { content, type LobbySetup } from "../application/table";
import { markerName, MarkerSwatch } from "./Board";
import {
	createDraft,
	createSeat,
	type LobbyDraft,
	markers,
	type SeatDraft,
	validateLobby,
} from "./lobbyModel";

export function Lobby({
	onStart,
	onBack,
	pending,
	error,
}: {
	onStart: (setup: LobbySetup) => void;
	onBack: () => void;
	pending: boolean;
	error: string;
}) {
	const [draft, setDraft] = useState(createDraft);
	const validation = validateLobby(draft);
	const ready = draft.seats.filter((seat) => seat.ready).length;
	const canStart =
		validation.settings.success &&
		validation.countValid &&
		validation.seatErrors.every((message) => message === null) &&
		ready === draft.seats.length;
	const nextMarker = markers.find((marker) =>
		draft.seats.every((seat) => seat.marker !== marker),
	);

	function settings(changes: Partial<Omit<LobbyDraft, "seats">>) {
		setDraft((current) => ({
			...current,
			...changes,
			seats: current.seats.map((seat) => ({ ...seat, ready: false })),
		}));
	}

	function editSeat(id: string, update: Partial<SeatDraft>) {
		setDraft((current) => ({
			...current,
			seats: current.seats.map((seat) =>
				seat.id === id ? { ...seat, ...update } : seat,
			),
		}));
	}

	function submit(event: FormEvent) {
		event.preventDefault();
		if (!canStart || pending || !validation.settings.success) return;
		const host = draft.seats[0];
		if (!host) return;
		onStart({
			room: crypto.randomUUID(),
			gameplayHost: host.id,
			settings: validation.settings.data,
			seats: draft.seats.map((seat) => ({ ...seat, name: seat.name.trim() })),
			committedAtUtcMs: Date.now(),
		});
	}

	return (
		<main className="local-lobby">
			<header className="local-lobby-header">
				<button
					type="button"
					className="local-button local-button-plain"
					onClick={onBack}
				>
					← Home
				</button>
				<span className="local-edition">Metro Market</span>
			</header>
			<div className="local-lobby-content">
				<div className="local-lobby-title">
					<h1>Set the table</h1>
					<p>Play together on this device. Pass it around for each decision.</p>
				</div>
				<form className="local-lobby-form" onSubmit={submit} noValidate>
					<fieldset disabled={pending} className="local-lobby-seats">
						<legend>Players</legend>
						{draft.seats.map((seat, index) => {
							const problem = validation.seatErrors[index];
							const helpId = `seat-help-${seat.id}`;
							return (
								<div className="local-lobby-seat" key={seat.id}>
									<MarkerSwatch marker={seat.marker} />
									<div className="local-seat-name">
										<label htmlFor={seat.id}>
											Player {index + 1} name{index === 0 ? " (host)" : ""}
										</label>
										<input
											id={seat.id}
											value={seat.name}
											maxLength={48}
											aria-invalid={Boolean(seat.name && problem)}
											aria-describedby={
												seat.name && problem ? helpId : undefined
											}
											onChange={(event) =>
												editSeat(seat.id, {
													name: event.target.value,
													ready: false,
												})
											}
										/>
										{seat.name && problem && (
											<small className="local-error" id={helpId}>
												{problem}
											</small>
										)}
									</div>
									<label className="local-lobby-marker">
										Marker for player {index + 1}
										<select
											value={seat.marker}
											onChange={(event) =>
												editSeat(seat.id, {
													marker: event.target.value,
													ready: false,
												})
											}
										>
											{markers.map((marker) => (
												<option
													key={marker}
													value={marker}
													disabled={draft.seats.some(
														(other) =>
															other !== seat && other.marker === marker,
													)}
												>
													{markerName(marker)}
												</option>
											))}
										</select>
									</label>
									<label className="local-check">
										<input
											type="checkbox"
											checked={seat.ready && !problem}
											disabled={Boolean(problem)}
											onChange={(event) =>
												editSeat(seat.id, { ready: event.target.checked })
											}
										/>
										<span>
											Ready
											<span className="local-sr-only"> player {index + 1}</span>
										</span>
									</label>
									{index >= content.config.minPlayers && (
										<button
											type="button"
											className="local-button local-button-plain"
											aria-label={`Remove player ${index + 1}`}
											onClick={() =>
												setDraft((current) => ({
													...current,
													seats: current.seats.filter(
														(other) => other !== seat,
													),
												}))
											}
										>
											Remove
										</button>
									)}
								</div>
							);
						})}
						<button
							type="button"
							className="local-button"
							disabled={draft.seats.length >= draft.cap || !nextMarker}
							onClick={() => {
								if (!nextMarker || draft.seats.length >= draft.cap) return;
								const seat = createSeat(nextMarker);
								setDraft((current) => ({
									...current,
									seats: [...current.seats, seat],
								}));
							}}
						>
							Add player
						</button>
						<p className="local-ready" aria-live="polite">
							{ready} of {draft.seats.length} ready
						</p>
					</fieldset>
					<fieldset disabled={pending} className="local-lobby-settings">
						<legend>Game settings</legend>
						<label>
							Player cap
							<select
								value={draft.cap}
								onChange={(event) =>
									settings({ cap: Number(event.target.value) })
								}
							>
								{markers
									.slice(content.config.minPlayers - 1)
									.map((marker, i) => {
										const cap = i + content.config.minPlayers;
										return (
											<option
												key={marker}
												value={cap}
												disabled={draft.seats.length > cap}
											>
												{cap} players
											</option>
										);
									})}
							</select>
						</label>
						<label htmlFor="local-purchase">Purchase timeout (seconds)</label>
						<input
							id="local-purchase"
							inputMode="numeric"
							value={draft.purchase}
							aria-invalid={!validation.purchaseValid}
							aria-describedby="local-purchase-help"
							onChange={(event) => settings({ purchase: event.target.value })}
						/>
						<small
							id="local-purchase-help"
							className={validation.purchaseValid ? undefined : "local-error"}
						>
							Enter a whole number from 1 to 3,600.
						</small>
						<label htmlFor="local-rounds">Round limit</label>
						<input
							id="local-rounds"
							inputMode="numeric"
							value={draft.rounds}
							disabled={draft.unlimited}
							aria-invalid={!validation.roundsValid}
							aria-describedby={
								validation.roundsValid ? undefined : "local-rounds-help"
							}
							onChange={(event) => settings({ rounds: event.target.value })}
						/>
						{!validation.roundsValid && (
							<small id="local-rounds-help" className="local-error">
								Enter a positive whole number.
							</small>
						)}
						<label className="local-check">
							<input
								type="checkbox"
								checked={draft.unlimited}
								onChange={(event) =>
									settings({ unlimited: event.target.checked })
								}
							/>{" "}
							Unlimited rounds
						</label>
						<details>
							<summary>Metro Market rules</summary>
							<ul>
								<li>
									Everyone starts with{" "}
									{content.config.startingCash.toLocaleString()} credits. Roll
									one d20 per turn.
								</li>
								<li>
									Cross or land on Central Hub clockwise to collect{" "}
									{content.config.hubAward} credits.
								</li>
								<li>
									Declining, timing out or lacking cash opens an auction. Any
									solvent player can bid. A valid bid restarts the{" "}
									{content.config.auctionSeconds}-second clock.
								</li>
								<li>
									Active districts earn a 25% rent bonus. Only active stage-zero
									permits can be pledged or traded.
								</li>
								<li>
									The last solvent player wins. At the round limit, highest net
									worth wins.
								</li>
							</ul>
						</details>
					</fieldset>
					<div className="local-lobby-start">
						{error && <p role="alert">{error}</p>}
						<button
							type="submit"
							className="local-button local-button-primary"
							disabled={pending || !canStart}
						>
							{pending ? "Starting…" : "Start game"}
						</button>
					</div>
				</form>
			</div>
		</main>
	);
}
