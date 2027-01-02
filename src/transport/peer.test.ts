import { EventEmitter } from "node:events";
import type { DataConnection, Peer, PeerOptions } from "peerjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_FRAME_BYTES, PeerTransport } from "./peer";

class MockConnection extends EventEmitter {
	open = false;
	label = "nothing-personal-v1";
	serialization = "raw";
	reliable = true;
	dataChannel = {
		ordered: true,
		maxPacketLifeTime: null,
		maxRetransmits: null,
		readyState: "open",
		bufferedAmount: 0,
		send: vi.fn(),
	};
	close = vi.fn(() => {
		this.open = false;
		this.emit("close");
	});

	constructor(readonly peer: string) {
		super();
	}

	openLink(): void {
		this.open = true;
		this.emit("open");
	}
}

class MockPeer extends EventEmitter {
	open = false;
	disconnected = false;
	destroyed = false;
	options?: PeerOptions;
	connections = new Map<string, MockConnection>();
	connect = vi.fn((id: string) => {
		const connection = new MockConnection(id);
		this.connections.set(id, connection);
		return connection as unknown as DataConnection;
	});

	openSignaling(): void {
		this.open = true;
		this.disconnected = false;
		this.emit("open");
	}

	disconnect(): void {
		this.open = false;
		this.disconnected = true;
		this.emit("disconnected");
	}

	destroy(): void {
		this.destroyed = true;
		this.disconnect();
		this.emit("close");
	}

	reconnect = vi.fn(() => this.openSignaling());
}

const seats: Record<string, string> = {
	first: "a",
	second: "b",
	last: "c",
	duplicate: "b",
};
const cleanup: PeerTransport[] = [];

function fixture(
	id: "first" | "second" = "first",
	endpoint = "https://example.invalid:8443/signaling",
) {
	const client = new MockPeer();
	const events = vi.fn();
	const transport = new PeerTransport({
		id,
		seat: seats[id] ?? "",
		seatForPeer: (peer) => seats[peer],
		endpoint,
		factory: (_, options) => {
			client.options = options;
			return client as unknown as Peer;
		},
		onEvent: events,
		random: () => 0.5,
	});
	cleanup.push(transport);
	return { client, events, transport };
}

afterEach(() => {
	for (const transport of cleanup.splice(0)) transport.close();
	vi.useRealTimers();
});

describe("PeerTransport", () => {
	it("requires secure signaling and uses STUN without an implicit TURN service", async () => {
		expect(() => fixture("first", "http://example.invalid")).toThrow(/HTTPS/u);
		expect(() =>
			fixture("first", "https://example.invalid/?token=private"),
		).toThrow(/HTTPS/u);
		const { client, transport } = fixture();
		const discovery = transport.discover("second");
		expect(client.options).toMatchObject({
			host: "example.invalid",
			port: 8443,
			path: "/signaling",
			secure: true,
			config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] },
		});
		client.openSignaling();
		await expect(discovery).resolves.toBe("second");
		expect(client.connect).not.toHaveBeenCalled();
	});

	it("deduplicates concurrent dials, duplicate opens and incoming connections by seat", async () => {
		const { client, transport, events } = fixture("second");
		const firstWait = transport.connect("first");
		const secondWait = transport.connect("first");
		client.openSignaling();
		const incoming = new MockConnection("first");
		client.emit("connection", incoming);
		client.emit("connection", incoming);
		incoming.openLink();
		incoming.openLink();
		const duplicate = new MockConnection("first");
		const wrongDirection = new MockConnection("last");
		client.emit("connection", duplicate);
		client.emit("connection", wrongDirection);
		await Promise.all([firstWait, secondWait]);
		expect(incoming.close).not.toHaveBeenCalled();
		expect(duplicate.close).toHaveBeenCalledOnce();
		expect(wrongDirection.close).toHaveBeenCalledOnce();
		expect(
			events.mock.calls.filter(([event]) => event.kind === "link"),
		).toHaveLength(1);
		expect(client.connect).not.toHaveBeenCalled();
	});

	it("passes ordered binary frames, bounds sends and closes on invalid input", async () => {
		const { client, transport } = fixture();
		const listener = vi.fn();
		transport.onMessage(listener);
		const dial = transport.connect("second");
		const duplicate = transport.connect("second");
		client.openSignaling();
		await Promise.resolve();
		const connection = client.connections.get("second");
		if (!connection) throw new Error("Expected outgoing connection");
		connection.openLink();
		await Promise.all([dial, duplicate]);
		expect(client.connect).toHaveBeenCalledExactlyOnceWith("second", {
			label: "nothing-personal-v1",
			reliable: true,
			serialization: "raw",
		});
		await expect(transport.connect("duplicate")).rejects.toThrow(
			/different peer/u,
		);
		await transport.send("second", { number: 1 });
		expect(connection.dataChannel.send).toHaveBeenCalledExactlyOnceWith(
			new TextEncoder().encode('{"number":1}'),
		);
		connection.emit("data", new TextEncoder().encode('{"number":2}').buffer);
		expect(listener).toHaveBeenCalledExactlyOnceWith("second", { number: 2 });
		await expect(
			transport.send("second", "é".repeat(MAX_FRAME_BYTES)),
		).rejects.toThrow(/frame limit/u);
		connection.dataChannel.bufferedAmount = 64 * 1024;
		await expect(transport.send("second", {})).rejects.toThrow(
			/buffer is full/u,
		);
		connection.emit("data", new ArrayBuffer(MAX_FRAME_BYTES + 1));
		expect(connection.close).toHaveBeenCalledOnce();
		expect(listener).toHaveBeenCalledOnce();
	});

	it("rejects signaling and remote errors without disconnecting healthy peers", async () => {
		const { client, transport } = fixture();
		const start = transport.start();
		client.emit("error", { type: "socket-error" });
		await expect(start).rejects.toThrow(/PeerServer connection was lost/u);
		client.openSignaling();
		const healthy = transport.connect("last");
		await Promise.resolve();
		await Promise.resolve();
		const connection = client.connections.get("last");
		if (!connection) throw new Error("Expected outgoing connection");
		connection.openLink();
		await healthy;
		const unavailable = transport.connect("second");
		await Promise.resolve();
		await Promise.resolve();
		client.emit("error", {
			type: "peer-unavailable",
			message: "Could not connect to peer second",
		});
		await expect(unavailable).rejects.toThrow(/Remote peer is unavailable/u);
		client.emit("error", { type: "network" });
		client.disconnect();
		await transport.send("last", { number: 1 });
		expect(connection.close).not.toHaveBeenCalled();
	});

	it("waits before reconnecting, preserves connection ownership and cancels pending retries", async () => {
		vi.useFakeTimers();
		const { client, transport } = fixture();
		const retry = transport.reconnect("second");
		client.openSignaling();
		await vi.advanceTimersByTimeAsync(0);
		client.connections.get("second")?.emit("error", new Error("ICE failure"));
		client.disconnect();
		await vi.advanceTimersByTimeAsync(249);
		expect(client.connect).toHaveBeenCalledOnce();
		expect(client.reconnect).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(client.reconnect).toHaveBeenCalledOnce();
		expect(client.connect).toHaveBeenCalledTimes(2);
		client.connections.get("second")?.openLink();
		await retry;
		transport.close("second");

		const canceled = transport.reconnect("second");
		await vi.advanceTimersByTimeAsync(0);
		client.connections.get("second")?.emit("error", new Error("ICE failure"));
		await vi.advanceTimersByTimeAsync(1);
		transport.close("second");
		await expect(canceled).rejects.toThrow(/closed/u);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(client.connect).toHaveBeenCalledTimes(3);
	});
});
