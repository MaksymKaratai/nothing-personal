import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { content } from "./content";
import { Landing } from "./ui/Landing";

const container = document.getElementById("root");
if (!container) throw new Error("The application root is missing.");

const { title, tagline, mapName, minPlayers, maxPlayers, tiles } =
	content.config;

createRoot(container).render(
	<StrictMode>
		<Landing
			title={title}
			tagline={tagline}
			mapName={mapName}
			minPlayers={minPlayers}
			maxPlayers={maxPlayers}
			tiles={tiles}
		/>
	</StrictMode>,
);
