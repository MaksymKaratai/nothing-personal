import { useEffect, useRef, useState } from "react";
import { content, type LobbySetup } from "../application/table";
import type { LocalTable, OpenLocalTable } from "../session/local-table";
import { Landing } from "./Landing";
import { Lobby } from "./Lobby";
import { Table } from "./Table";
import "./table.css";

const localHash = "#/local";

export function App({
	openTable,
	initialTable = null,
}: {
	openTable: OpenLocalTable;
	initialTable?: LocalTable | null;
}) {
	const [local, setLocal] = useState(
		() => Boolean(initialTable) || location.hash === localHash,
	);
	const [table, setTable] = useState(initialTable);
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const opening = useRef(false);
	const route = useRef(local);
	const activeTable = useRef(initialTable);

	const screen = table ? "table" : local ? "lobby" : "landing";
	useEffect(() => {
		if (screen !== "landing") window.scrollTo(0, 0);
	}, [screen]);

	useEffect(() => {
		const navigate = () => {
			const nextLocal = location.hash === localHash;
			route.current = nextLocal;
			setLocal(nextLocal);
			if (!nextLocal && activeTable.current) {
				void activeTable.current.close();
				activeTable.current = null;
				setTable(null);
			}
		};
		addEventListener("hashchange", navigate);
		return () => removeEventListener("hashchange", navigate);
	}, []);

	function go(next: boolean) {
		route.current = next;
		setLocal(next);
		location.hash = next ? localHash : "";
	}

	async function start(setup: LobbySetup) {
		if (opening.current) return;
		opening.current = true;
		setPending(true);
		setError("");
		try {
			const room = await openTable(setup);
			if (!route.current) {
				await room.close();
				return;
			}
			activeTable.current = room;
			setTable(room);
		} catch {
			setError(
				"Could not start the game. Check the table settings and try again.",
			);
		} finally {
			opening.current = false;
			setPending(false);
		}
	}

	function lobby() {
		if (activeTable.current) void activeTable.current.close();
		activeTable.current = null;
		setTable(null);
	}

	if (table) return <Table table={table} onLobby={lobby} />;
	if (local)
		return (
			<Lobby
				onBack={() => go(false)}
				onStart={(setup) => void start(setup)}
				pending={pending}
				error={error}
			/>
		);
	return <Landing {...content.config} onCreate={() => go(true)} />;
}
