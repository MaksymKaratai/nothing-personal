import {
	type KeyboardEvent,
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import previewArt from "../../content/metro-market/v0.3/art/board.svg";
import {
	content,
	movementStepMs,
	type PermitState,
	type PlayerState,
	portfolio,
	type TableView,
	type Tile,
} from "../application/table";
import { deckNames, iconArt } from "./boardArt";
import {
	BOARD_CENTER,
	BOARD_SIZE,
	boardPoint,
	constrainCamera,
	MARKER_SPACING,
	markerOffset,
	nextTile,
	type Point,
	TILE_COUNT,
	TRACK_INNER,
	TRACK_OUTER,
	tileWedge,
	ZOOM_LEVELS,
} from "./boardGeometry";
import { markerDesign } from "./BoardMarkers";
import { credits, tileNumber } from "./boardText";
import "./board.css";

type Permit = (typeof content.permits)[number];

export { BoardDetails } from "./BoardDetails";
export { markerName, MarkerSwatch } from "./BoardMarkers";
export { credits } from "./boardText";

export type BoardMovement = Readonly<{
	seatId: string;
	path: readonly number[];
}>;

type BoardProps = Readonly<{
	view: TableView;
	selectedTile: number;
	onSelectTile: (index: number) => void;
	movement?: BoardMovement | null;
	reducedMotion: boolean;
}>;

type Deck = keyof typeof deckNames;

type TileListing = Readonly<{
	tile: Tile;
	permit: Permit | undefined;
	holding: PermitState | undefined;
	owner: PlayerState | undefined;
	activeDistrict: boolean;
	occupants: readonly PlayerState[];
}>;

const permits = new Map(content.permits.map((permit) => [permit.id, permit]));
const center = { x: BOARD_CENTER, y: BOARD_CENTER };
function tileInk(tile: Tile): string {
	switch (tile.type) {
		case "business":
			return tile.color;
		case "transit":
			return "#cd5538";
		case "service":
			return "#3d8295";
		case "event":
			return tile.deck === "city" ? "#68a995" : "#efab43";
		default:
			return "#efab43";
	}
}

function tilePaper(type: Tile["type"]): string {
	switch (type) {
		case "business":
			return "#fff1d3";
		case "transit":
			return "#f8e8ce";
		case "service":
			return "#e2ece1";
		default:
			return "#fbe0a3";
	}
}

function specialTileLine(tile: Tile): string {
	switch (tile.type) {
		case "hub":
			return `+${content.config.hubAward} cr`;
		case "fee":
			return `−${tile.amount} cr`;
		case "event":
			return "Draw a card";
		case "inspection":
			return "Inspection hold";
		case "rest":
			return "Rest space";
		default:
			return "";
	}
}

function SpecialTileIcon({
	type,
	deck,
}: Readonly<{ type: Tile["type"]; deck: Deck | undefined }>) {
	return (
		<g
			fill="none"
			stroke="#173b3d"
			strokeWidth="4"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{type === "hub" && (
				<>
					<path d="M13 48L50 16 87 48M22 42v39h56V42M13 81h74" />
					<path
						d="M29 52h13v12H29zM58 52h13v12H58zM43 81V67h14v14"
						fill="#65aba2"
					/>
					<circle cx="50" cy="37" r="5" fill="#edaa47" />
				</>
			)}
			{type === "event" && (
				<>
					<rect x="17" y="23" width="66" height="53" rx="5" fill="#fff3d7" />
					{deck === "city" ? (
						<path d="M28 34h16v17H28zM54 35h18M54 47h18M28 61h44" />
					) : (
						<path d="M29 63l14-14 9 8 19-20M57 37h14v14" />
					)}
				</>
			)}
			{type === "fee" && (
				<>
					<path
						d="M49 31H29c-8 0-13 5-13 11s5 11 13 11h14M43 53H25c-8 0-13 5-13 11s5 11 13 11h41"
						fill="#f5c46a"
					/>
					<circle cx="64" cy="50" r="23" fill="#edaa47" />
					<path d="M69 40c-9-4-15 0-15 10s6 14 15 10" />
				</>
			)}
			{type === "inspection" && (
				<>
					<path d="M13 39L50 17l37 22ZM14 79h72M19 74h62M25 45v25M42 45v25M58 45v25M75 45v25" />
					<path d="M30 34h40" stroke="#b98439" />
				</>
			)}
			{type === "rest" && (
				<>
					<path d="M17 73h66M31 70V52m38 18V52M50 72V44" />
					<path
						d="M50 25c-8 0-14 13-14 25 0 8 5 12 14 12s14-4 14-12c0-12-6-25-14-25ZM28 39c-7 0-12 8-12 15s5 11 12 11 12-4 12-11-5-15-12-15Zm44 0c-7 0-12 8-12 15s5 11 12 11 12-4 12-11-5-15-12-15Z"
						fill="#79ab83"
					/>
				</>
			)}
		</g>
	);
}

export function DeckBack({ deck }: Readonly<{ deck: Deck }>) {
	return (
		<span className={`metro-deck-back metro-deck-${deck}`}>
			<svg viewBox="0 0 64 84" aria-hidden="true">
				<rect
					x="4"
					y="2"
					width="55"
					height="78"
					rx="7"
					className="metro-deck-stack"
				/>
				<rect
					x="1"
					y="0"
					width="55"
					height="78"
					rx="7"
					className="metro-deck-sheet"
				/>
				<rect
					x="6"
					y="5"
					width="45"
					height="68"
					rx="5"
					className="metro-deck-border"
				/>
				<path
					d="M28.5 15L45 39L28.5 63 12 39Z"
					className="metro-deck-diamond"
				/>
				<g transform="translate(9 18) scale(.39)">
					<SpecialTileIcon type="event" deck={deck} />
				</g>
			</svg>
			<span>{deckNames[deck]}</span>
		</span>
	);
}

function tileLabelLines(name: string): readonly string[] {
	const words = name.split(" ");
	return words.length > 2
		? [words.slice(0, -1).join(" "), words.at(-1) ?? ""]
		: words;
}

function ownerInitials(name: string): string {
	const words = name.trim().split(/\s+/u);
	const first = Array.from(words[0] ?? "").slice(0, words.length > 1 ? 1 : 2);
	return [...first, ...Array.from(words[1] ?? "").slice(0, 1)]
		.join("")
		.toLocaleUpperCase();
}

function OwnershipMark({ data }: Readonly<{ data: TileListing }>) {
	if (!data.owner || !data.holding) return null;
	const { x, y } = boardPoint(data.tile.index, 1119);
	const color = markerDesign(data.owner.marker).ink;
	return (
		<g transform={`translate(${x} ${y})`} className="metro-map-ownership">
			<rect
				x="-83"
				y="-26"
				width="166"
				height="52"
				rx="22"
				fill="#173a3d"
				stroke="#ffefc5"
				strokeWidth="5"
			/>
			<path
				d="M-61 -21h43v42h-43a17 17 0 0 1-17-17v-8a17 17 0 0 1 17-17Z"
				fill={color}
			/>
			<text x="-48" y="9" fill="#fff7e4" fontSize="27" fontWeight="800">
				{ownerInitials(data.owner.name)}
			</text>
			{data.holding.pledged ? (
				<path
					d="M-4 -1h23v16H-4zM0 -1v-5a7 7 0 0 1 14 0v5"
					stroke="#ffcf72"
					strokeWidth="4"
					strokeLinejoin="round"
					fill="none"
				/>
			) : (
				<text x="13" y="9" fill="#fff7e4" fontSize="25" fontWeight="750">
					S{data.holding.stage}
				</text>
			)}
			{data.activeDistrict && (
				<path
					d="M52 -15L56 -5H67L58 2 62 13 52 6 42 13 46 2 37 -5H48Z"
					fill="#ffcf72"
				/>
			)}
		</g>
	);
}

function TileArtwork({
	data,
	selected,
}: Readonly<{ data: TileListing; selected: boolean }>) {
	const { tile, permit, owner } = data;
	const label = boardPoint(tile.index, 1250);
	const number = boardPoint(tile.index, 1421);
	const artwork = permit ? iconArt(permit.id) : undefined;
	const color = tileInk(tile);
	return (
		<g
			id={`tile-${tile.index}`}
			data-board-tile={tile.index}
			data-selected={selected}
			className="metro-map-tile"
		>
			<path
				d={tileWedge(tile.index, TRACK_INNER, TRACK_OUTER)}
				fill={tilePaper(tile.type)}
				stroke="#234749"
				strokeWidth="4"
			/>
			<path d={tileWedge(tile.index, 1382, TRACK_OUTER)} fill={color} />
			<circle
				className="metro-map-index-dot"
				cx={number.x}
				cy={number.y}
				r="28"
				fill={selected ? "#ffdc88" : "#173a3d"}
				stroke={selected ? "#173a3d" : "none"}
				strokeWidth="4"
			/>
			<text
				className="metro-map-index-number"
				x={number.x}
				y={number.y + 11}
				fill={selected ? "#173a3d" : "#fff4d8"}
				fontSize="30"
				fontWeight="800"
			>
				{tileNumber(tile.index)}
			</text>
			<g transform={`translate(${label.x} ${label.y})`}>
				<g className="metro-map-icon">
					{artwork ? (
						<image href={artwork} x="-53" y="-53" width="106" height="106" />
					) : (
						<g transform="translate(-50 -50)">
							<SpecialTileIcon
								type={tile.type}
								deck={tile.type === "event" ? tile.deck : undefined}
							/>
						</g>
					)}
				</g>
				<g fill="#173a3d" className="metro-map-type">
					<text y="21" fontSize="31" fontWeight="800">
						{tileLabelLines(tile.name).map((line) => (
							<tspan key={line} x="0" dy="32">
								{line}
							</tspan>
						))}
					</text>
					{!owner && (
						<text y="117" fontSize="24" fill="#614a30" fontWeight="750">
							{permit ? `${permit.price} cr` : specialTileLine(tile)}
						</text>
					)}
				</g>
			</g>
			<OwnershipMark data={data} />
			<path
				className="metro-map-hit"
				d={tileWedge(tile.index, TRACK_INNER, TRACK_OUTER)}
			>
				<title>
					{tileNumber(tile.index)} {tile.name}
				</title>
			</path>
		</g>
	);
}

function MarkerCluster({
	tile,
	players,
	activeSeat,
}: Readonly<{
	tile: number;
	players: readonly PlayerState[];
	activeSeat: string;
}>) {
	const anchor = boardPoint(tile, players.length > 3 ? 900 : 992);
	const edge = boardPoint(tile, TRACK_INNER + 5);
	const backingWidth = Math.min(3, players.length) * MARKER_SPACING + 6;
	const backingHeight = Math.ceil(players.length / 3) * MARKER_SPACING + 6;
	return (
		<g data-board-cluster={tile} className="metro-map-clusters">
			{players.length > 3 && (
				<>
					<path
						d={`M${anchor.x} ${anchor.y}L${edge.x} ${edge.y}`}
						stroke="#183a3d"
						strokeWidth="15"
						strokeLinecap="round"
					/>
					<path
						d={`M${anchor.x} ${anchor.y}L${edge.x} ${edge.y}`}
						stroke="#ffe9b4"
						strokeWidth="6"
						strokeLinecap="round"
					/>
					<circle
						cx={edge.x}
						cy={edge.y}
						r="12"
						fill="#ffe9b4"
						stroke="#183a3d"
						strokeWidth="5"
					/>
				</>
			)}
			<rect
				className="metro-marker-backing"
				x={anchor.x - backingWidth / 2}
				y={anchor.y - backingHeight / 2}
				width={backingWidth}
				height={backingHeight}
				rx="40"
				fill="#122f31"
				stroke="#102628"
				strokeWidth="6"
			/>
			{players.map((player, slot) => {
				const offset = markerOffset(slot, players.length);
				const { ink, name, shape } = markerDesign(player.marker);
				return (
					<g
						key={player.id}
						data-board-marker={player.marker}
						data-marker-shape={name}
						transform={`translate(${anchor.x + offset.x} ${anchor.y + offset.y})`}
					>
						{player.id === activeSeat && <circle r="38" fill="#ffcc68" />}
						<circle r="31" fill={ink} stroke="#fff3d6" strokeWidth="4" />
						<path d={shape} transform="scale(1.24)" fill="#fff9e9" />
					</g>
				);
			})}
		</g>
	);
}

type Drag = Readonly<{
	pointerId: number;
	start: Point;
	camera: Point;
	dragged: boolean;
}>;

function useMovingTile(
	movement: BoardMovement | null | undefined,
	reducedMotion: boolean,
) {
	const [frame, setFrame] = useState<{
		movement: BoardMovement;
		step: number;
	} | null>(null);
	useEffect(() => {
		if (!movement || reducedMotion || movement.path.length < 2) return;
		let step = 0;
		let timer: ReturnType<typeof setTimeout>;
		const tick = () => {
			step += 1;
			setFrame({ movement, step });
			if (step < movement.path.length - 1)
				timer = setTimeout(tick, movementStepMs);
		};
		timer = setTimeout(tick, movementStepMs);
		return () => clearTimeout(timer);
	}, [movement, reducedMotion]);
	if (!movement || reducedMotion) return undefined;
	return movement.path[frame?.movement === movement ? frame.step : 0];
}

function listStatus({
	tile,
	permit,
	holding,
	owner,
	activeDistrict,
}: TileListing): string {
	if (tile.type === "hub")
		return `Collect ${credits(content.config.hubAward)} on a clockwise crossing or landing`;
	if (tile.type === "fee") return `Pay ${credits(tile.amount)}`;
	if (!permit) return specialTileLine(tile);
	if (!holding || !owner) return `Unowned · ${credits(permit.price)}`;
	const stage = permit.kind === "business" ? ` · Stage ${holding.stage}` : "";
	const status = holding.pledged
		? " · Pledged"
		: activeDistrict
			? " · Active district"
			: "";
	return `${owner.name}${stage}${status}`;
}

function TileListContent({ data }: Readonly<{ data: TileListing }>) {
	return (
		<>
			<span className="metro-list-index">{tileNumber(data.tile.index)}</span>
			<span className="metro-list-info">
				<strong>{data.tile.name}</strong>
				<span>{listStatus(data)}</span>
				{data.occupants.length > 0 && (
					<span className="metro-list-occupants">
						Players here:{" "}
						{data.occupants.map((player) => player.name).join(", ")}
					</span>
				)}
			</span>
		</>
	);
}

export function Board({
	view,
	selectedTile,
	onSelectTile,
	movement,
	reducedMotion,
}: BoardProps) {
	const [mode, setMode] = useState<"map" | "list">("map");
	const [zoom, setZoom] = useState(0);
	const [camera, setCamera] = useState<Point>(center);
	const [panning, setPanning] = useState(false);
	const sectionId = useId();
	const skylineClip = useId();
	const mapRef = useRef<SVGSVGElement>(null);
	const buttons = useRef<Array<HTMLButtonElement | null>>([]);
	const drag = useRef<Drag | null>(null);
	const ignoreClick = useRef(false);
	const scale = ZOOM_LEVELS[zoom] ?? 1;
	const movingTile = useMovingTile(movement, reducedMotion);
	const players = view.players.filter((player) => !player.eliminated);
	const districtsByOwner = new Map(
		view.players.map((player) => [
			player.id,
			portfolio(view, player.id).completeDistricts,
		]),
	);
	const listings = content.board.map<TileListing>((tile) => {
		const permit = "permit" in tile ? permits.get(tile.permit) : undefined;
		const holding = permit
			? view.permits.find(({ id }) => id === permit.id)
			: undefined;
		const owner = view.players.find(({ id }) => id === holding?.owner);
		return {
			tile,
			permit,
			holding,
			owner,
			activeDistrict:
				permit?.kind === "business" &&
				owner !== undefined &&
				(districtsByOwner.get(owner.id)?.includes(permit.district) ?? false),
			occupants: players.filter(({ position }) => position === tile.index),
		};
	});
	const visualGroups = new Map<number, PlayerState[]>();
	for (const player of players) {
		const position =
			movement?.seatId === player.id
				? (movingTile ?? player.position)
				: player.position;
		const group = visualGroups.get(position) ?? [];
		group.push(player);
		visualGroups.set(position, group);
	}

	function changeZoom(level: number) {
		const nextScale = ZOOM_LEVELS[level];
		if (nextScale === undefined) return;
		setZoom(level);
		setCamera(
			constrainCamera(
				zoom === 0 ? boardPoint(selectedTile, 1180) : camera,
				nextScale,
			),
		);
	}

	function selectTile(index: number, frameTile = false) {
		onSelectTile(index);
		if (zoom > 0 && frameTile)
			setCamera(constrainCamera(boardPoint(index, 1180), scale));
	}

	function navigateTile(
		event: KeyboardEvent,
		index: number,
		fromList: boolean,
	) {
		let next: number;
		switch (event.key) {
			case "ArrowUp":
			case "ArrowLeft":
				next = nextTile(index, -1);
				break;
			case "ArrowRight":
			case "ArrowDown":
				next = nextTile(index, 1);
				break;
			case "Home":
				next = 0;
				break;
			case "End":
				next = TILE_COUNT - 1;
				break;
			default:
				return;
		}
		event.preventDefault();
		selectTile(next, true);
		if (fromList) buttons.current[next]?.focus();
	}

	function mapKeys(event: KeyboardEvent<SVGSVGElement>) {
		const deltas: Record<string, Point> = {
			ArrowLeft: { x: -160, y: 0 },
			ArrowRight: { x: 160, y: 0 },
			ArrowUp: { x: 0, y: -160 },
			ArrowDown: { x: 0, y: 160 },
		};
		const delta = event.shiftKey ? deltas[event.key] : undefined;
		if (delta && zoom > 0) {
			event.preventDefault();
			setCamera((current) =>
				constrainCamera(
					{ x: current.x + delta.x, y: current.y + delta.y },
					scale,
				),
			);
			return;
		}
		navigateTile(event, selectedTile, false);
	}

	function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
		ignoreClick.current = false;
		if (zoom === 0 || event.button !== 0 || !event.isPrimary) return;
		drag.current = {
			pointerId: event.pointerId,
			start: { x: event.clientX, y: event.clientY },
			camera,
			dragged: false,
		};
	}

	function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
		const pending = drag.current;
		if (!pending || pending.pointerId !== event.pointerId || !mapRef.current)
			return;
		const dx = event.clientX - pending.start.x;
		const dy = event.clientY - pending.start.y;
		if (!pending.dragged && Math.hypot(dx, dy) < 5) return;
		if (!pending.dragged) {
			event.currentTarget.setPointerCapture(event.pointerId);
			drag.current = { ...pending, dragged: true };
			setPanning(true);
		}
		const unit =
			BOARD_SIZE / (mapRef.current.getBoundingClientRect().width * scale);
		setCamera(
			constrainCamera(
				{ x: pending.camera.x - dx * unit, y: pending.camera.y - dy * unit },
				scale,
			),
		);
	}

	function endDrag() {
		if (drag.current) ignoreClick.current = drag.current.dragged;
		drag.current = null;
		setPanning(false);
	}

	const selectedName = content.board[selectedTile]?.name ?? "";
	return (
		<section className="metro-board" aria-labelledby={`${sectionId}-heading`}>
			<header className="metro-board-header">
				<h2 id={`${sectionId}-heading`}>City map</h2>
				<fieldset className="metro-board-switch" aria-label="Board view">
					<button
						type="button"
						aria-pressed={mode === "map"}
						aria-controls={`${sectionId}-map`}
						onClick={() => setMode("map")}
					>
						Map
					</button>
					<button
						type="button"
						aria-pressed={mode === "list"}
						aria-controls={`${sectionId}-list`}
						onClick={() => setMode("list")}
					>
						Tile list
					</button>
				</fieldset>
			</header>
			<div
				className={
					mode === "list" ? "metro-board-list-panel" : "metro-visually-hidden"
				}
			>
				{mode === "list" && (
					<p className="metro-visually-hidden" id={`${sectionId}-list-help`}>
						Use the arrow keys to select a space. Home jumps to Central Hub and
						End jumps to the last space.
					</p>
				)}
				<ol
					id={`${sectionId}-list`}
					// biome-ignore lint/a11y/noRedundantRoles: WebKit strips implicit list semantics when CSS hides native list markers.
					role="list"
					className="metro-board-list"
					start={0}
					aria-label="Metro Market spaces"
					aria-describedby={
						mode === "list" ? `${sectionId}-list-help` : undefined
					}
				>
					{listings.map((data) => (
						<li
							key={data.tile.index}
							aria-current={
								mode === "map" && data.tile.index === selectedTile
									? "location"
									: undefined
							}
						>
							{mode === "list" ? (
								<button
									type="button"
									className="metro-list-tile"
									aria-pressed={data.tile.index === selectedTile}
									aria-controls="metro-tile-details"
									tabIndex={data.tile.index === selectedTile ? 0 : -1}
									ref={(element) => {
										buttons.current[data.tile.index] = element;
									}}
									onClick={() => selectTile(data.tile.index, true)}
									onKeyDown={(event) =>
										navigateTile(event, data.tile.index, true)
									}
								>
									<TileListContent data={data} />
								</button>
							) : (
								<TileListContent data={data} />
							)}
						</li>
					))}
				</ol>
			</div>
			<div
				id={`${sectionId}-map`}
				hidden={mode !== "map"}
				className="metro-board-map-panel"
			>
				<div className="metro-board-viewport" data-zoomed={zoom > 0}>
					<p className="metro-visually-hidden" id={`${sectionId}-map-help`}>
						Use the arrow keys to inspect adjacent spaces, Home or End to jump
						to the first or last space, and Shift with the arrow keys to pan
						when zoomed.
					</p>
					<svg
						ref={mapRef}
						viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
						className="metro-map-svg"
						role="application"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: The viewport provides keyboard navigation, selection and panning.
						tabIndex={0}
						aria-label={`City map. Selected space ${selectedTile}, ${selectedName}`}
						aria-describedby={`${sectionId}-map-help`}
						aria-controls="metro-tile-details"
						data-panning={panning}
						onKeyDown={mapKeys}
						onPointerDown={pointerDown}
						onPointerMove={pointerMove}
						onPointerUp={endDrag}
						onPointerCancel={endDrag}
						onLostPointerCapture={endDrag}
						onClick={(event) => {
							if (ignoreClick.current || !(event.target instanceof Element))
								return;
							const tile = event.target
								.closest("[data-board-tile]")
								?.getAttribute("data-board-tile");
							if (tile != null) selectTile(Number(tile));
						}}
					>
						<defs>
							<clipPath id={skylineClip}>
								<circle cx={BOARD_CENTER} cy={BOARD_CENTER} r="1058" />
							</clipPath>
						</defs>
						{/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: Visual paths have no tab stops. The viewport and tile list expose keyboard navigation. */}
						<g
							transform={`translate(${BOARD_CENTER} ${BOARD_CENTER}) scale(${scale}) translate(${-camera.x} ${-camera.y})`}
							aria-hidden="true"
							data-board-camera=""
						>
							<circle
								cx={BOARD_CENTER}
								cy={BOARD_CENTER}
								r="1491"
								fill="#193c3e"
								stroke="#bc8e49"
								strokeWidth="4"
							/>
							<circle
								cx={BOARD_CENTER}
								cy={BOARD_CENTER}
								r="1476"
								fill="#15383b"
								stroke="#edba67"
								strokeWidth="8"
							/>
							<circle
								cx={BOARD_CENTER}
								cy={BOARD_CENTER}
								r="1061"
								fill="#376b6b"
								stroke="#edba67"
								strokeWidth="8"
							/>
							<image
								href={previewArt}
								width={BOARD_SIZE}
								height={BOARD_SIZE}
								clipPath={`url(#${skylineClip})`}
								className="metro-map-skyline"
							/>
							{listings.map((data) => (
								<TileArtwork
									key={data.tile.index}
									data={data}
									selected={selectedTile === data.tile.index}
								/>
							))}
							<path
								d={tileWedge(selectedTile, TRACK_INNER + 8, TRACK_OUTER - 7)}
								fill="none"
								stroke="#fff3ba"
								strokeWidth="17"
								className="metro-map-selected"
							/>
							<path
								d={tileWedge(selectedTile, TRACK_INNER + 8, TRACK_OUTER - 7)}
								fill="none"
								stroke="#17444a"
								strokeWidth="8"
								className="metro-map-selected"
							/>
							{Array.from(visualGroups, ([tile, occupants]) => (
								<MarkerCluster
									key={tile}
									tile={tile}
									players={occupants}
									activeSeat={view.activeSeat}
								/>
							))}
						</g>
					</svg>
					{zoom === 0 && (
						<div className="metro-map-decks">
							<DeckBack deck="city" />
							<DeckBack deck="market" />
						</div>
					)}
				</div>
			</div>
			<footer className="metro-board-footer">
				<div className="metro-board-summary">
					<p
						className="metro-map-selection"
						role="status"
						aria-live="polite"
						aria-atomic="true"
					>
						<span className="metro-visually-hidden">Selected space </span>
						<span>{tileNumber(selectedTile)}</span>{" "}
						<strong>{selectedName}</strong>
					</p>
					<button
						type="button"
						className="metro-open-details"
						aria-controls="metro-tile-details"
						onClick={() => {
							const details = document.getElementById("metro-tile-details");
							details?.focus({ preventScroll: true });
							details?.scrollIntoView({ block: "nearest" });
						}}
					>
						View details
					</button>
				</div>
				<fieldset
					hidden={mode !== "map"}
					className="metro-map-tools"
					aria-label="Map zoom"
				>
					<button
						type="button"
						aria-label="Zoom out"
						disabled={zoom === 0}
						onClick={() => changeZoom(zoom - 1)}
					>
						−
					</button>
					<button
						type="button"
						aria-label="Zoom in"
						disabled={zoom === ZOOM_LEVELS.length - 1}
						onClick={() => changeZoom(zoom + 1)}
					>
						+
					</button>
					<button
						type="button"
						onClick={() => changeZoom(0)}
						disabled={zoom === 0}
					>
						Reset
					</button>
				</fieldset>
			</footer>
		</section>
	);
}
