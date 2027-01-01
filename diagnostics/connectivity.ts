import type { PeerId } from "../src/session/transport";
import { PeerTransport, type PeerTransportEvent } from "../src/transport/peer";

type Invite = { host: PeerId; secret: string };
type CachedRoom = { id: PeerId; guests: PeerId[]; expiresAt: number };
type LinkStats = Awaited<ReturnType<PeerTransport["connectionStats"]>>;
type Auth = {
	challenge: string;
	authenticated: boolean;
	proofVerified: boolean;
	readySent: boolean;
	readyReceived: boolean;
	stats?: NonNullable<LinkStats>;
	measurement?: Promise<LinkStats>;
	challengeAnswered: boolean;
	deadline: ReturnType<typeof setTimeout>;
	incoming: Promise<void>;
	queued: number;
	startedAt: number;
	reconnecting: boolean;
	firstAckMs?: number;
	reconnectMs?: number;
	closeTimer?: ReturnType<typeof setTimeout>;
	ready: Promise<void>;
	accept: () => void;
	refuse: (error: Error) => void;
};
type ConnectionKind = "join" | "mesh" | "reconnect" | "repair";
type Message = { kind: unknown; [key: string]: unknown };

function el<T extends HTMLElement = HTMLElement>(id: string): T {
	const element = document.getElementById(id);
	if (!element) throw new Error(`Missing diagnostic element: ${id}`);
	return element as T;
}

const DIRECTORY_TTL_MS = 72 * 60 * 60 * 1000;
const FIRST_REPAIR_DELAY_MS = 250;
const MAX_REPAIR_DELAY_MS = 4_000;
const MANUAL_CLOSE_TIMEOUT_MS = 1_000;
const hostId = /^host-[\da-f-]{36}$/u;
const guestId = /^guest-[\da-f-]{36}$/u;
const uuid = /^[\da-f-]{36}$/u;
const remote = el<HTMLSelectElement>("remote");
const relay = el<HTMLInputElement>("relay");
const activity = el("activity");
const encoder = new TextEncoder();
const rawInvite = location.hash.slice(1);
if (location.hash)
	history.replaceState(null, "", location.pathname + location.search);
const invite = readInvite(rawInvite);

function readInvite(fragment: string): Invite | undefined {
	const [host, secret, extra] = fragment.split(".");
	if (
		!host ||
		!hostId.test(host) ||
		!secret ||
		!/^[\da-f-]{72}$/u.test(secret) ||
		extra !== undefined
	) {
		return;
	}
	return { host, secret };
}

function roomStorageKey(host: PeerId): string {
	return `nothing-personal.diagnostics.room.${host}`;
}

function guestDirectory(value: unknown): value is PeerId[] {
	return (
		Array.isArray(value) &&
		value.length <= 5 &&
		value.every((id) => typeof id === "string" && guestId.test(id))
	);
}

function readCachedRoom(host: PeerId): CachedRoom | undefined {
	try {
		const key = roomStorageKey(host);
		const stored = localStorage.getItem(key);
		if (!stored) return;
		const value = JSON.parse(stored) as Partial<CachedRoom> | null;
		const now = Date.now();
		if (
			value &&
			typeof value.id === "string" &&
			guestId.test(value.id) &&
			guestDirectory(value.guests) &&
			typeof value.expiresAt === "number" &&
			value.expiresAt > now &&
			value.expiresAt <= now + DIRECTORY_TTL_MS
		) {
			return { id: value.id, guests: value.guests, expiresAt: value.expiresAt };
		}
		localStorage.removeItem(key);
	} catch {
		// A diagnostic can still join through the creator without saved routing data.
	}
}

function iceOptions(): RTCConfiguration | undefined {
	if (!relay.checked) return;
	const urls = el<HTMLInputElement>("turn-url").value.trim();
	const username = el<HTMLInputElement>("turn-user").value;
	const field = el<HTMLInputElement>("turn-key");
	const credential = field.value;
	if (!/^turns?:\S+$/u.test(urls) || !username || !credential) {
		throw new Error("Enter a TURN URL and temporary credentials");
	}
	field.value = "";
	return {
		iceTransportPolicy: "relay",
		iceServers: [{ urls, username, credential }],
	};
}

class CounterSession {
	readonly transport: PeerTransport;
	#host: PeerId;
	#id: PeerId;
	#expiresAt: number;
	#directory: Set<PeerId>;
	#key: Promise<CryptoKey>;
	#auth = new Map<PeerId, Auth>();
	#pending = new Map<PeerId, number>();
	#received = new Map<PeerId, number>();
	#acked = new Map<PeerId, number>();
	#connecting = new Map<
		PeerId,
		{
			startedAt: number;
			kind: ConnectionKind;
			ready: Promise<void>;
		}
	>();
	#repairs = new Map<PeerId, ReturnType<typeof setTimeout>>();
	#manualClose = new Map<PeerId, "local" | "remote">();
	#closing = false;
	#next = 0;

	constructor(
		current: Invite,
		id: PeerId,
		endpoint: string,
		ice: RTCConfiguration | undefined,
		cached?: CachedRoom,
	) {
		this.#host = current.host;
		this.#id = id;
		this.#expiresAt = cached?.expiresAt ?? Date.now() + DIRECTORY_TTL_MS;
		this.#directory = new Set([current.host, ...(cached?.guests ?? [])]);
		this.#key = crypto.subtle.importKey(
			"raw",
			encoder.encode(current.secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign", "verify"],
		);
		this.transport = new PeerTransport({
			id,
			seat: id,
			seatForPeer: (peer) =>
				peer === this.#host || guestId.test(peer) ? peer : undefined,
			...(endpoint ? { endpoint } : {}),
			...(ice ? { ice } : {}),
			onEvent: (event) => this.#onEvent(event),
		});
		this.transport.onMessage((peer, message) => {
			const auth = this.#auth.get(peer);
			if (!auth) return;
			if (auth.queued >= 16) {
				this.transport.close(peer);
				activity.textContent = "Diagnostic message queue was exceeded";
				return;
			}
			auth.queued++;
			auth.incoming = auth.incoming
				.then(() => this.#receive(peer, auth, message))
				.catch(() => {
					if (this.#auth.get(peer) !== auth) return;
					this.transport.close(peer);
					activity.textContent =
						"Peer authentication or message validation failed";
				})
				.finally(() => {
					auth.queued--;
				});
		});
	}

	async start(): Promise<void> {
		if (this.#id === this.#host) return this.transport.start();
		if (!this.#directory.has(this.#id))
			return this.#connect(this.#host, "join");

		try {
			await Promise.any(
				[...this.#directory]
					.filter((peer) => peer !== this.#id)
					.map((peer) =>
						this.#connect(peer, peer === this.#host ? "join" : "mesh"),
					),
			);
		} catch {
			throw new Error("No cached diagnostic peer could be reached");
		}
	}

	close(): void {
		this.#closing = true;
		for (const peer of this.#repairs.keys()) this.#cancelRepair(peer);
		this.transport.close();
	}

	async disconnect(peer: PeerId): Promise<void> {
		this.#manualClose.set(peer, "local");
		this.#cancelRepair(peer);
		const auth = this.#auth.get(peer);
		if (!auth?.authenticated) {
			this.transport.close(peer);
			this.render();
			return;
		}

		// Give the remote end a chance to suppress automatic redial before it closes.
		auth.closeTimer = setTimeout(
			() => this.transport.close(peer),
			MANUAL_CLOSE_TIMEOUT_MS,
		);
		this.render();
		try {
			await this.transport.send(peer, { kind: "disconnect" });
		} catch {
			this.transport.close(peer);
		}
	}

	async send(peer: PeerId): Promise<void> {
		if (!this.#auth.get(peer)?.authenticated)
			throw new Error("An authenticated peer is required");
		if (this.#pending.has(peer))
			throw new Error("An acknowledgment is pending");
		const number = ++this.#next;
		this.#pending.set(peer, number);
		this.render();
		try {
			await this.transport.send(peer, { kind: "update", number });
		} catch (error) {
			this.#pending.delete(peer);
			this.render();
			throw error;
		}
	}

	reconnect(peer: PeerId): Promise<void> {
		this.#manualClose.delete(peer);
		return this.#connect(peer, "reconnect");
	}

	#cancelRepair(peer: PeerId): void {
		clearTimeout(this.#repairs.get(peer));
		this.#repairs.delete(peer);
	}

	#scheduleRepair(peer: PeerId, delay = FIRST_REPAIR_DELAY_MS): void {
		if (
			this.#closing ||
			this.#repairs.has(peer) ||
			this.#manualClose.has(peer) ||
			!this.#directory.has(peer) ||
			!guestId.test(this.#id) ||
			!guestId.test(peer) ||
			this.#id >= peer
		)
			return;

		const timer = setTimeout(
			() => {
				void this.#connect(peer, "repair").catch(() => {
					if (this.#repairs.get(peer) !== timer) return;
					this.#repairs.delete(peer);
					this.#scheduleRepair(peer, Math.min(delay * 2, MAX_REPAIR_DELAY_MS));
				});
			},
			delay * (0.5 + 0.5 * Math.random()),
		);
		this.#repairs.set(peer, timer);
	}

	#connect(peer: PeerId, kind: ConnectionKind): Promise<void> {
		const existing = this.#auth.get(peer) ?? this.#connecting.get(peer);
		if (existing) return existing.ready;

		const startedAt = performance.now();
		const ready = this.#establish(peer, kind).finally(() => {
			this.#connecting.delete(peer);
			this.render();
		});
		this.#connecting.set(peer, { startedAt, kind, ready });
		this.render();
		return ready;
	}

	async #establish(peer: PeerId, kind: ConnectionKind): Promise<void> {
		if (kind === "join")
			await this.transport.connect(await this.transport.discover(peer));
		else if (kind === "repair") await this.transport.connect(peer);
		else await this.transport.reconnect(peer);

		const auth = this.#auth.get(peer);
		if (!auth)
			throw new Error("Diagnostic connection closed before authentication");
		return auth.ready;
	}

	async measureRoute(peer: PeerId): Promise<void> {
		const link = this.#auth.get(peer);
		if (!link?.authenticated) return;
		const measurement = this.transport.connectionStats(peer);
		link.measurement = measurement;
		try {
			const stats = await measurement;
			if (this.#auth.get(peer) !== link || link.measurement !== measurement)
				return;
			if (stats) link.stats = stats;
			else delete link.stats;
			this.render();
		} catch (error) {
			if (
				this.#auth.get(peer) === link &&
				link.measurement === measurement &&
				remote.value === peer
			) {
				throw error;
			}
		}
	}

	render(): void {
		const selected = remote.value;
		const members = [...this.#directory].filter((peer) => peer !== this.#id);
		remote.replaceChildren(
			...members.map((peer) => {
				const option = document.createElement("option");
				option.value = peer;
				option.textContent =
					peer === this.#host ? "Creator" : `Guest ${peer.slice(6, 14)}`;
				return option;
			}),
		);
		if (members.includes(selected)) remote.value = selected;
		const peer = remote.value;
		const auth = this.#auth.get(peer);
		const authenticated = auth?.authenticated === true;
		const closing = auth?.closeTimer !== undefined;
		const connecting = this.#connecting.has(peer);
		const repairing = this.#repairs.has(peer);
		el("links").textContent = String(
			members.filter((member) => this.#auth.get(member)?.authenticated).length,
		);
		el("received").textContent = String(this.#received.get(peer) ?? "—");
		el("acked").textContent = String(this.#acked.get(peer) ?? "—");
		el("route").textContent = auth?.stats?.route ?? "—";
		el("gathering").textContent = auth?.stats?.gathering ?? "—";
		el("latency").textContent =
			auth?.firstAckMs === undefined
				? "—"
				: `${Math.round(auth.firstAckMs)} ms`;
		el("reconnect-time").textContent =
			auth?.reconnectMs === undefined
				? "—"
				: `${Math.round(auth.reconnectMs)} ms`;
		el<HTMLButtonElement>("send").disabled =
			!authenticated || closing || this.#pending.has(peer);
		el<HTMLButtonElement>("drop").disabled =
			closing || (!authenticated && !connecting && !repairing);
		el<HTMLButtonElement>("stats").disabled = !authenticated;
		el<HTMLButtonElement>("reconnect").disabled =
			!peer || authenticated || connecting;
	}

	#onEvent(event: PeerTransportEvent): void {
		if (event.kind === "signaling") {
			el("signaling").textContent = event.state === "open" ? "Open" : "Offline";
			return;
		}
		const { peer } = event;
		if (event.state === "closed") {
			const auth = this.#auth.get(peer);
			if (auth) {
				clearTimeout(auth.deadline);
				clearTimeout(auth.closeTimer);
				auth.refuse(
					new Error("Diagnostic connection closed before authentication"),
				);
			}
			this.#auth.delete(peer);
			this.#pending.delete(peer);
			if (auth?.authenticated) this.#scheduleRepair(peer);
			this.render();
			return;
		}
		if (this.#manualClose.get(peer) === "local") {
			this.transport.close(peer);
			return;
		}
		const challenge = crypto.randomUUID();
		const connecting = this.#connecting.get(peer);
		let accept!: Auth["accept"];
		let refuse!: Auth["refuse"];
		const ready = new Promise<void>((resolve, reject) => {
			accept = resolve;
			refuse = reject;
		});
		void ready.catch(() => {});
		const auth: Auth = {
			challenge,
			authenticated: false,
			proofVerified: false,
			readySent: false,
			readyReceived: false,
			challengeAnswered: false,
			startedAt: connecting?.startedAt ?? performance.now(),
			reconnecting: connecting?.kind === "reconnect",
			ready,
			accept,
			refuse,
			deadline: setTimeout(() => {
				if (this.#auth.get(peer) === auth && !auth.authenticated) {
					this.transport.close(peer);
					activity.textContent = "Peer authentication timed out";
				}
			}, 5000),
			incoming: Promise.resolve(),
			queued: 0,
		};
		this.#auth.set(peer, auth);
		void this.transport
			.send(peer, { kind: "challenge", challenge })
			.catch(() => {
				if (this.#auth.get(peer) === auth) this.transport.close(peer);
			});
	}

	#proofData(
		signer: PeerId,
		recipient: PeerId,
		challenge: string,
	): Uint8Array<ArrayBuffer> {
		return encoder.encode(
			JSON.stringify([
				"diagnostics-v1",
				this.#host,
				signer,
				recipient,
				challenge,
			]),
		);
	}

	async #receive(peer: PeerId, auth: Auth, input: unknown): Promise<void> {
		if (this.#auth.get(peer) !== auth) return;
		if (!input || typeof input !== "object" || !("kind" in input))
			throw new Error("Invalid diagnostic message");
		const message = input as Message;
		if (
			message.kind === "challenge" &&
			!auth.challengeAnswered &&
			typeof message.challenge === "string" &&
			uuid.test(message.challenge)
		) {
			auth.challengeAnswered = true;
			const proof = await crypto.subtle.sign(
				"HMAC",
				await this.#key,
				this.#proofData(this.#id, peer, message.challenge),
			);
			if (this.#auth.get(peer) !== auth) return;
			const hex = Array.from(new Uint8Array(proof), (byte) =>
				byte.toString(16).padStart(2, "0"),
			).join("");
			await this.transport.send(peer, { kind: "proof", hex });
			return;
		}
		if (
			message.kind === "proof" &&
			!auth.proofVerified &&
			typeof message.hex === "string" &&
			/^[0-9a-f]{64}$/u.test(message.hex)
		) {
			const proof = Uint8Array.from(message.hex.match(/../gu) ?? [], (byte) =>
				Number.parseInt(byte, 16),
			);
			const valid = await crypto.subtle.verify(
				"HMAC",
				await this.#key,
				proof,
				this.#proofData(peer, this.#id, auth.challenge),
			);
			if (this.#auth.get(peer) !== auth) return;
			if (!valid) throw new Error("Invalid invite proof");
			auth.proofVerified = true;
			if (this.#id === this.#host) await this.#publishDirectory(peer);
			await this.#advanceAdmission(peer, auth);
			return;
		}
		if (!auth.proofVerified) throw new Error("Unauthenticated peer");
		if (message.kind === "ready" && !auth.readyReceived) {
			auth.readyReceived = true;
			await this.#advanceAdmission(peer, auth);
			return;
		}
		if (message.kind === "directory" && peer === this.#host) {
			const members = message.guests;
			if (!guestDirectory(members) || !members.includes(this.#id)) {
				throw new Error("Invalid peer directory");
			}
			this.#directory = new Set([this.#host, ...members]);
			this.#persistDirectory();
			await Promise.all(
				[...this.#auth].map(([member, link]) =>
					this.#advanceAdmission(member, link),
				),
			);
			for (const member of this.#directory) {
				if (
					member === this.#id ||
					member === this.#host ||
					this.#auth.has(member) ||
					this.#manualClose.has(member)
				)
					continue;
				void this.#connect(member, "mesh").catch(() => {
					activity.textContent = "A directory link is unavailable";
				});
			}
			this.render();
			return;
		}
		if (!auth.authenticated)
			throw new Error("Peer has not finished directory admission");
		if (message.kind === "disconnect" && this.#directory.has(peer)) {
			if (!this.#manualClose.has(peer)) this.#manualClose.set(peer, "remote");
			this.#cancelRepair(peer);
			this.transport.close(peer);
			return;
		}
		if (
			!this.#directory.has(peer) ||
			typeof message.number !== "number" ||
			!Number.isSafeInteger(message.number) ||
			message.number <= 0
		) {
			throw new Error("Invalid sequence or unknown peer");
		}
		const number = message.number;
		if (message.kind === "update") {
			this.#received.set(peer, number);
			await this.transport.send(peer, { kind: "ack", number });
		} else if (message.kind === "ack" && this.#pending.get(peer) === number) {
			this.#pending.delete(peer);
			this.#acked.set(peer, number);
			auth.firstAckMs ??= performance.now() - auth.startedAt;
		} else {
			throw new Error("Unexpected diagnostic acknowledgment");
		}
		this.render();
	}

	async #advanceAdmission(peer: PeerId, auth: Auth): Promise<void> {
		if (
			this.#auth.get(peer) !== auth ||
			auth.authenticated ||
			!auth.proofVerified ||
			!this.#directory.has(this.#id) ||
			!this.#directory.has(peer)
		)
			return;

		if (!auth.readySent) {
			auth.readySent = true;
			try {
				await this.transport.send(peer, { kind: "ready" });
			} catch {
				if (this.#auth.get(peer) === auth) this.transport.close(peer);
				return;
			}
		}
		if (
			this.#auth.get(peer) !== auth ||
			!auth.readyReceived ||
			auth.authenticated
		)
			return;

		auth.authenticated = true;
		this.#manualClose.delete(peer);
		this.#cancelRepair(peer);
		clearTimeout(auth.deadline);
		if (auth.reconnecting)
			auth.reconnectMs = performance.now() - auth.startedAt;
		auth.accept();
		this.render();
	}

	async #publishDirectory(peer: PeerId): Promise<void> {
		if (this.#directory.size >= 6 && !this.#directory.has(peer))
			throw new Error("Diagnostic room is full");
		this.#directory.add(peer);
		const guests = [...this.#directory].filter((id) => id !== this.#host);
		await Promise.all(
			guests
				.filter((id) => this.#auth.get(id)?.proofVerified)
				.map((id) =>
					this.transport
						.send(id, { kind: "directory", guests })
						.catch(() => this.transport.close(id)),
				),
		);
	}

	#persistDirectory(): void {
		if (this.#expiresAt <= Date.now()) return;
		try {
			const record: CachedRoom = {
				id: this.#id,
				guests: [...this.#directory].filter((id) => id !== this.#host),
				expiresAt: this.#expiresAt,
			};
			localStorage.setItem(roomStorageKey(this.#host), JSON.stringify(record));
		} catch {
			activity.textContent = "Diagnostic routing storage is unavailable";
		}
	}
}

let session: CounterSession | undefined;

function invoke(action: () => Promise<void> | void): void {
	void Promise.resolve()
		.then(action)
		.catch((error: unknown) => {
			activity.textContent =
				error instanceof Error ? error.message : "Diagnostic action failed";
		});
}

async function start(asGuest: boolean): Promise<void> {
	if (!window.isSecureContext)
		throw new Error("Open this page over HTTPS or loopback");
	if (session) return;
	const endpoint = el<HTMLInputElement>("endpoint").value.trim();
	const ice = iceOptions();
	const current = asGuest
		? invite
		: {
				host: `host-${crypto.randomUUID()}`,
				secret: crypto.randomUUID() + crypto.randomUUID(),
			};
	if (!current) throw new Error("This diagnostic invite is invalid");
	const cached = asGuest ? readCachedRoom(current.host) : undefined;
	const id = asGuest
		? (cached?.id ?? `guest-${crypto.randomUUID()}`)
		: current.host;
	const diagnostic = new CounterSession(current, id, endpoint, ice, cached);
	session = diagnostic;
	el<HTMLFieldSetElement>("setup").disabled = true;
	activity.textContent = "Connecting";
	try {
		await diagnostic.start();
	} catch (error) {
		diagnostic.close();
		session = undefined;
		el<HTMLFieldSetElement>("setup").disabled = false;
		throw error;
	}
	if (!asGuest) {
		const url = new URL(location.pathname, location.origin);
		url.hash = `${current.host}.${current.secret}`;
		el<HTMLInputElement>("invite").value = url.href;
		el("invite-label").hidden = false;
	}
	el("controls").hidden = false;
	activity.textContent = asGuest
		? "Diagnostic channel opened"
		: "Ready for a join";
	diagnostic.render();
}

relay.addEventListener("change", () => {
	el("relay-options").hidden = !relay.checked;
});
el("host").addEventListener("click", () => invoke(() => start(false)));
el("join").addEventListener("click", () => invoke(() => start(true)));
el("send").addEventListener("click", () =>
	invoke(() => session?.send(remote.value)),
);
el("drop").addEventListener("click", () =>
	invoke(() => session?.disconnect(remote.value)),
);
el("reconnect").addEventListener("click", () =>
	invoke(() => session?.reconnect(remote.value)),
);
el("pause").addEventListener("click", () =>
	session?.transport.suspendSignaling(),
);
el("resume").addEventListener("click", () =>
	invoke(() => session?.transport.resumeSignaling()),
);
el("stats").addEventListener("click", () =>
	invoke(() => session?.measureRoute(remote.value)),
);
remote.addEventListener("change", () => session?.render());
window.addEventListener("pagehide", () => session?.close());
window.addEventListener("hashchange", () => {
	if (location.hash) location.reload();
});
if (rawInvite) {
	el("host").hidden = true;
	el("join").hidden = !invite;
	activity.textContent = invite
		? "Diagnostic invite received"
		: "This diagnostic invite is invalid";
}
