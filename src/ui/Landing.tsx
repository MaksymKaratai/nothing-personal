import boardUrl from "../../content/metro-market/v0.3/art/board.svg";
import "./landing.css";

type LandingProps = {
	title: string;
	tagline: string;
	mapName: string;
	minPlayers: number;
	maxPlayers: number;
	tiles: number;
	onCreate: () => void;
};

export function Landing({
	title,
	tagline,
	mapName,
	minPlayers,
	maxPlayers,
	tiles,
	onCreate,
}: LandingProps) {
	return (
		<main className="landing">
			<div className="intro">
				<div className="edition">
					<div className="edition-name">
						<span className="edition-mark" aria-hidden="true" />
						{mapName}
					</div>
					<span>
						{minPlayers}–{maxPlayers} players
					</span>
				</div>
				<div className="hero">
					<h1>{title}</h1>
					<p className="tagline">{tagline}</p>
					<div className="actions">
						<button type="button" onClick={onCreate}>
							Create game
						</button>
						<button type="button" disabled aria-describedby="room-status">
							Join game
						</button>
					</div>
					<p className="room-status" id="room-status">
						Create a pass-and-play game on this device. Online joining is still
						in development.
					</p>
				</div>
			</div>
			<div className="board-panel">
				<img
					className="board"
					src={boardUrl}
					alt={`${mapName} game board, with a riverside city encircled by ${tiles} spaces`}
					fetchPriority="high"
					width={3000}
					height={3000}
				/>
			</div>
		</main>
	);
}
