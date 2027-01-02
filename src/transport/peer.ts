import {
	type DataConnection,
	Peer,
	type PeerOptions,
	SerializationType,
} from "peerjs";
import type { MessageListener, PeerId, Transport } from "../session/transport";

export const MAX_FRAME_BYTES = 16 * 1024;
const MAX_BUFFERED_BYTES = 64 * 1024;
const MAX_LINKS = 5;
const ATTEMPT_TIMEOUT_MS = 8_000;
const LABEL = "nothing-personal-v1";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

type PeerClient = Pick<
	Peer,
	| "open"
	| "destroyed"
	| "disconnected"
	| "on"
	| "connect"
	| "disconnect"
	| "reconnect"
	| "destroy"
>;

export type PeerTransportEvent =
	| { kind: "signaling"; state: "open" | "offline" }
	| { kind: "link"; peer: PeerId; state: "open" | "closed" };

export interface PeerTransportOptions {
	id: PeerId;
	seat: string;
	/** Resolves a routing seat. Only the session can authenticate membership. */
	seatForPeer: (peer: PeerId) => string | undefined;
	endpoint?: string;
	ice?: RTCConfiguration;
	factory?: (id: PeerId, options: PeerOptions) => PeerClient;
	onEvent?: (event: PeerTransportEvent) => void;
	random?: () => number;
}

interface Attempt {
	promise: Promise<void>;
	resolve: () => void;
	reject: (error: Error) => void;
}

interface Link extends Attempt {
	peer: PeerId;
	connection?: DataConnection;
	timer: ReturnType<typeof setTimeout>;
	opened: boolean;
}

function validatePeerId(id: string): void {
	if (id.length > 128 || !/^[A-Za-z0-9]+(?:[ _-][A-Za-z0-9]+)*$/u.test(id)) {
		throw new Error("Invalid peer ID");
	}
}

function signalingOptions(endpoint: string | undefined): PeerOptions {
	if (endpoint === undefined) return { secure: true };
	const url = new URL(endpoint);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash
	) {
		throw new Error(
			"PeerServer endpoint must be an HTTPS URL without credentials, query or fragment",
		);
	}
	return {
		host: url.hostname,
		port: Number(url.port || 443),
		path: url.pathname,
		secure: true,
	};
}

function detachedAttempt(): Attempt {
	let resolve!: Attempt["resolve"];
	let reject!: Attempt["reject"];
	const promise = new Promise<void>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	// An unsolicited incoming connection can time out before anyone awaits it.
	void promise.catch(() => {});
	return { promise, resolve, reject };
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted();
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", cancel);
			resolve();
		}, ms);
		function cancel() {
			clearTimeout(timer);
			reject(signal.reason);
		}
		signal.addEventListener("abort", cancel, { once: true });
	});
}

export class PeerTransport implements Transport {
	#options: PeerTransportOptions;
	#settings: PeerOptions;
	#client?: PeerClient;
	#signaling: (Attempt & { timer: ReturnType<typeof setTimeout> }) | undefined;
	#links = new Map<string, Link>();
	#operations = new Map<
		string,
		{ cancel: AbortController; promise: Promise<void> }
	>();
	#listeners = new Set<MessageListener>();
	#closed = false;
	#suspended = false;

	constructor(options: PeerTransportOptions) {
		validatePeerId(options.id);
		if (!options.seat) throw new Error("A local seat is required");
		this.#options = options;
		this.#settings = {
			...signalingOptions(options.endpoint),
			referrerPolicy: "no-referrer",
			config: options.ice ?? {
				iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
			},
		};
	}

	start(): Promise<void> {
		if (this.#closed || this.#suspended) {
			return Promise.reject(new Error("Signaling is unavailable"));
		}
		if (this.#client?.open) return Promise.resolve();
		if (this.#signaling) return this.#signaling.promise;

		const attempt = detachedAttempt();
		this.#signaling = {
			...attempt,
			timer: setTimeout(() => {
				this.#finishSignaling(new Error("PeerServer connection timed out"));
				this.#client?.disconnect();
			}, ATTEMPT_TIMEOUT_MS),
		};

		try {
			if (!this.#client || this.#client.destroyed) this.#startClient();
			else if (this.#client.disconnected) this.#client.reconnect();
		} catch {
			this.#finishSignaling(new Error("Could not start PeerServer connection"));
		}
		return attempt.promise;
	}

	suspendSignaling(): void {
		this.#suspended = true;
		this.#finishSignaling(new Error("Signaling was suspended"));
		this.#client?.disconnect();
	}

	resumeSignaling(): Promise<void> {
		this.#suspended = false;
		return this.start();
	}

	async discover(rendezvous: string): Promise<PeerId> {
		validatePeerId(rendezvous);
		if (rendezvous === this.#options.id)
			throw new Error("Cannot discover the local peer");
		await this.start();
		// PeerServer does not need public peer listings. Reachability is proven by connect().
		return rendezvous;
	}

	async connect(peer: PeerId): Promise<void> {
		return this.#dial(peer, 1);
	}

	async reconnect(peer: PeerId): Promise<void> {
		return this.#dial(peer, 4);
	}

	async send(peer: PeerId, message: unknown): Promise<void> {
		const link = this.#links.get(this.#seat(peer));
		const channel = link?.connection?.dataChannel;
		if (link?.peer !== peer || !link.opened || channel?.readyState !== "open") {
			throw new Error("An open connection is required before sending");
		}
		const json = JSON.stringify(message);
		if (json === undefined)
			throw new Error("Message must be JSON serializable");
		if (json.length > MAX_FRAME_BYTES)
			throw new Error("Message exceeds frame limit");
		const data = encoder.encode(json);
		if (data.byteLength > MAX_FRAME_BYTES)
			throw new Error("Message exceeds frame limit");
		if (channel.bufferedAmount + data.byteLength > MAX_BUFFERED_BYTES) {
			throw new Error("Outbound channel buffer is full");
		}
		channel.send(data);
	}

	onMessage(listener: MessageListener): () => void {
		if (this.#closed) throw new Error("Transport is closed");
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	close(peer?: PeerId): void {
		if (peer !== undefined) {
			for (const [seat, link] of this.#links) {
				if (link.peer === peer)
					this.#removeLink(seat, link, new Error("Link was closed"));
			}
			this.#operations.get(peer)?.cancel.abort(new Error("Link was closed"));
			this.#operations.delete(peer);
			return;
		}
		if (this.#closed) return;
		this.#closed = true;
		for (const { cancel } of this.#operations.values()) {
			cancel.abort(new Error("Transport was closed"));
		}
		this.#operations.clear();
		for (const [seat, link] of this.#links) {
			this.#removeLink(seat, link, new Error("Transport was closed"));
		}
		this.#finishSignaling(new Error("Transport was closed"));
		this.#listeners.clear();
		this.#client?.destroy();
	}

	async connectionStats(peer: PeerId): Promise<
		| {
				gathering: RTCIceGatheringState;
				route: "direct" | "relay" | "unknown";
		  }
		| undefined
	> {
		const link = this.#links.get(this.#seat(peer));
		const connection = link?.connection?.peerConnection;
		if (link?.peer !== peer || !link.opened || !connection) return;
		const stats = await connection.getStats();
		let pairId: string | undefined;
		for (const report of stats.values()) {
			if (report.type === "transport" && report.selectedCandidatePairId) {
				pairId = report.selectedCandidatePairId;
				break;
			}
		}
		const pair = pairId ? stats.get(pairId) : undefined;
		const local = pair && stats.get(pair.localCandidateId);
		const remote = pair && stats.get(pair.remoteCandidateId);
		const route =
			local?.candidateType === "relay" || remote?.candidateType === "relay"
				? "relay"
				: local?.candidateType && remote?.candidateType
					? "direct"
					: "unknown";
		return { gathering: connection.iceGatheringState, route };
	}

	#startClient(): void {
		const makePeer =
			this.#options.factory ?? ((id, config) => new Peer(id, config));
		const client = makePeer(this.#options.id, this.#settings);
		this.#client = client;
		client.on("open", () => {
			if (this.#client !== client || this.#closed || this.#suspended) return;
			this.#finishSignaling();
			this.#options.onEvent?.({ kind: "signaling", state: "open" });
		});
		client.on("disconnected", () => {
			if (this.#client !== client || this.#closed) return;
			this.#signalingLost();
		});
		client.on("close", () => {
			if (this.#client !== client || this.#closed) return;
			this.#signalingLost();
		});
		client.on("error", (error) => {
			if (this.#client !== client || this.#closed) return;
			if (error.type === "peer-unavailable") {
				for (const [seat, link] of this.#links) {
					// PeerJS 1.5.5 reports the destination in the EXPIRE error text.
					if (
						!link.opened &&
						error.message === `Could not connect to peer ${link.peer}`
					) {
						this.#removeLink(
							seat,
							link,
							new Error("Remote peer is unavailable"),
						);
						break;
					}
				}
				return;
			}
			if (error.type === "webrtc") return;
			this.#signalingLost();
		});
		client.on("connection", (connection) => {
			if (this.#client !== client || this.#closed || this.#suspended)
				connection.close();
			else this.#accept(connection);
		});
	}

	#finishSignaling(error?: Error): void {
		const attempt = this.#signaling;
		if (!attempt) return;
		this.#signaling = undefined;
		clearTimeout(attempt.timer);
		if (error) attempt.reject(error);
		else attempt.resolve();
	}

	#signalingLost(): void {
		this.#finishSignaling(new Error("PeerServer connection was lost"));
		for (const [seat, link] of this.#links) {
			if (!link.opened)
				this.#removeLink(
					seat,
					link,
					new Error("PeerServer connection was lost"),
				);
		}
		this.#options.onEvent?.({ kind: "signaling", state: "offline" });
	}

	#seat(peer: PeerId): string {
		validatePeerId(peer);
		const seat = this.#options.seatForPeer(peer);
		if (peer === this.#options.id || !seat || seat === this.#options.seat) {
			throw new Error("No remote seat is available for this peer");
		}
		return seat;
	}

	#dial(peer: PeerId, tries: number): Promise<void> {
		if (this.#closed) throw new Error("Transport is closed");
		const seat = this.#seat(peer);
		const operation = this.#operations.get(peer);
		if (operation) return operation.promise;
		const cancel = new AbortController();
		const aborted = new Promise<void>((_, reject) => {
			cancel.signal.addEventListener(
				"abort",
				() => reject(cancel.signal.reason),
				{ once: true },
			);
		});
		const promise = Promise.race([
			this.#attempts(seat, peer, tries, cancel.signal),
			aborted,
		]).finally(() => {
			if (this.#operations.get(peer)?.cancel === cancel)
				this.#operations.delete(peer);
		});
		this.#operations.set(peer, { cancel, promise });
		return promise;
	}

	async #attempts(
		seat: string,
		peer: PeerId,
		tries: number,
		signal: AbortSignal,
	): Promise<void> {
		for (let index = 0; ; index++) {
			try {
				signal.throwIfAborted();
				let link = this.#links.get(seat);
				if (!link) {
					await this.start();
					signal.throwIfAborted();
					link = this.#links.get(seat) ?? this.#newLink(seat, peer);
				}
				if (link.peer !== peer)
					throw new Error("Remote seat already has a different peer");
				if (!link.connection && this.#options.seat < seat) {
					try {
						const connection = this.#client?.connect(peer, {
							reliable: true,
							serialization: SerializationType.None,
							label: LABEL,
						});
						if (!connection) throw new Error("PeerServer is unavailable");
						this.#watch(seat, link, connection);
					} catch {
						this.#removeLink(
							seat,
							link,
							new Error("Could not open peer connection"),
						);
					}
				}
				return await link.promise;
			} catch (error) {
				if (signal.aborted || index + 1 >= tries) throw error;
				const random = this.#options.random ?? Math.random;
				await delay(250 * 2 ** index * (0.5 + random()), signal);
			}
		}
	}

	#newLink(seat: string, peer: PeerId): Link {
		if (this.#links.size >= MAX_LINKS)
			throw new Error("Peer link limit reached");
		const link = {
			...detachedAttempt(),
			peer,
			opened: false,
			timer: setTimeout(() => {
				this.#removeLink(seat, link, new Error("Peer connection timed out"));
			}, ATTEMPT_TIMEOUT_MS),
		};
		this.#links.set(seat, link);
		return link;
	}

	#accept(connection: DataConnection): void {
		try {
			const seat = this.#seat(connection.peer);
			if (
				seat >= this.#options.seat ||
				connection.label !== LABEL ||
				connection.serialization !== SerializationType.None ||
				!connection.reliable
			) {
				connection.close();
				return;
			}
			const existing = this.#links.get(seat);
			if (existing?.connection === connection) return;
			if (
				existing &&
				(existing.peer !== connection.peer || existing.connection)
			) {
				connection.close();
				return;
			}
			this.#watch(
				seat,
				existing ?? this.#newLink(seat, connection.peer),
				connection,
			);
		} catch {
			connection.close();
		}
	}

	#watch(seat: string, link: Link, connection: DataConnection): void {
		link.connection = connection;
		const onOpen = () => {
			if (this.#links.get(seat) !== link || link.opened) return;
			const channel = connection.dataChannel;
			if (
				!channel?.ordered ||
				channel.maxPacketLifeTime !== null ||
				channel.maxRetransmits !== null
			) {
				this.#removeLink(
					seat,
					link,
					new Error("Peer channel must be reliable and ordered"),
				);
				return;
			}
			clearTimeout(link.timer);
			link.opened = true;
			link.resolve();
			this.#options.onEvent?.({ kind: "link", peer: link.peer, state: "open" });
		};
		connection.on("open", onOpen);
		connection.on("close", () =>
			this.#removeLink(seat, link, new Error("Peer connection closed")),
		);
		connection.on("error", () =>
			this.#removeLink(seat, link, new Error("Peer connection failed")),
		);
		connection.on("data", (data) => {
			if (this.#links.get(seat) !== link || !link.opened) return;
			let value: unknown;
			try {
				if (
					!(data instanceof ArrayBuffer) ||
					data.byteLength > MAX_FRAME_BYTES
				) {
					throw new Error("Invalid binary frame");
				}
				value = JSON.parse(decoder.decode(data));
			} catch {
				this.#removeLink(seat, link, new Error("Invalid peer message"));
				return;
			}
			for (const listener of [...this.#listeners]) listener(link.peer, value);
		});
		if (connection.open) onOpen();
	}

	#removeLink(seat: string, link: Link, error: Error): void {
		if (this.#links.get(seat) !== link) return;
		this.#links.delete(seat);
		clearTimeout(link.timer);
		link.reject(error);
		link.connection?.close();
		if (link.opened)
			this.#options.onEvent?.({
				kind: "link",
				peer: link.peer,
				state: "closed",
			});
	}
}
