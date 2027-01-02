import { createRoot } from "react-dom/client";
import { replay } from "../src/application/replay";
import type {
	GameAction,
	TableEvent,
	TableView,
} from "../src/application/table";
import { gameRules } from "../src/domain/game";
import { MemoryGameStore } from "../src/storage/memory";
import { App } from "../src/ui/App";
import { controlsFixtures } from "./controls-fixtures";
import { createFixture, openWithRolls } from "./local-fixture-support";

const root = document.getElementById("root");
if (!root) throw new Error("Fixture root missing.");
const app = createRoot(root);
const fixtures: typeof controlsFixtures & {
	stacked: (
		createTable: typeof createFixture,
	) => ReturnType<typeof createFixture>;
	event: (
		createTable: typeof createFixture,
	) => ReturnType<typeof createFixture>;
} = {
	...controlsFixtures,
	stacked: (createTable) =>
		createTable({
			names: [
				"Ada",
				"Bram",
				"Cass",
				"Devi",
				"Ellis",
				"Florence Alexandra de la Fontaine",
			],
			rolls: [1],
		}),
	event: (createTable) =>
		createTable({ names: ["Ada", "Bram"], rolls: [2], cityFirst: "CITY-01" }),
};
const fixture = new URL(location.href).searchParams.get("fixture");
const browserMatches = new MemoryGameStore<GameAction, TableEvent>();

declare global {
	interface Window {
		replayLocalFixture(room: string): Promise<TableView["result"]>;
	}
}

window.replayLocalFixture = async (room) => {
	const match = await browserMatches.load(room);
	if (!match)
		throw new Error(
			"The browser did not commit a match for the exported room.",
		);
	const state = await replay(match, gameRules);
	return state.game.result;
};
async function render() {
	const load =
		fixture && Object.hasOwn(fixtures, fixture)
			? fixtures[fixture as keyof typeof fixtures]
			: null;
	const table = load ? await load(createFixture) : null;
	app.render(
		<App
			initialTable={table}
			openTable={(setup) =>
				openWithRolls(setup, { rolls: [1, 3, 4, 5] }, browserMatches)
			}
		/>,
	);
}
void render().catch((error: unknown) =>
	app.render(<p role="alert">{String(error)}</p>),
);
