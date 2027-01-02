import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { GameAction, TableEvent } from "./application/table";
import { LocalTable } from "./session/local-table";
import { MemoryGameStore } from "./storage/memory";
import { App } from "./ui/App";

const container = document.getElementById("root");
if (!container) throw new Error("The application root is missing.");

createRoot(container).render(
	<StrictMode>
		<App
			openTable={(setup) =>
				LocalTable.open(setup, {
					store: new MemoryGameStore<GameAction, TableEvent>(),
				})
			}
		/>
	</StrictMode>,
);
