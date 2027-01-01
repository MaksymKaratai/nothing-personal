import type { MessageListener, PeerId, Transport } from "../session/transport";

type Endpoint = {
	connections: Set<PeerId>;
	listeners: Set<MessageListener>;
};

export class MemoryNetwork {
	#endpoints = new Map<PeerId, Endpoint>();

	open(id: PeerId): Transport {
		if (this.#endpoints.has(id)) {
			throw new Error(`Endpoint ${id} already exists`);
		}

		const endpoint: Endpoint = { connections: new Set(), listeners: new Set() };
		this.#endpoints.set(id, endpoint);

		const requireEndpoint = (peer: PeerId): Endpoint => {
			const destination = this.#endpoints.get(peer);
			if (this.#endpoints.get(id) !== endpoint || !destination) {
				throw new Error("Transport endpoint is unavailable");
			}
			return destination;
		};

		const connect = async (peer: PeerId) => {
			if (peer === id) {
				throw new Error("Transport cannot connect to its own endpoint");
			}
			const destination = requireEndpoint(peer);
			endpoint.connections.add(peer);
			destination.connections.add(id);
		};

		const disconnect = (peer: PeerId) => {
			endpoint.connections.delete(peer);
			this.#endpoints.get(peer)?.connections.delete(id);
		};

		return {
			async discover(rendezvous) {
				requireEndpoint(rendezvous);
				return rendezvous;
			},
			connect,
			async send(peer, message) {
				const destination = requireEndpoint(peer);
				if (!endpoint.connections.has(peer)) {
					throw new Error("A connection is required before sending");
				}
				const frame = structuredClone(message);
				for (const listener of [...destination.listeners]) {
					listener(id, structuredClone(frame));
				}
			},
			onMessage(listener) {
				endpoint.listeners.add(listener);
				return () => endpoint.listeners.delete(listener);
			},
			reconnect: connect,
			close: (peer) => {
				if (this.#endpoints.get(id) !== endpoint) {
					return;
				}
				if (peer !== undefined) {
					disconnect(peer);
					return;
				}
				for (const connected of endpoint.connections) {
					disconnect(connected);
				}
				endpoint.listeners.clear();
				this.#endpoints.delete(id);
			},
		};
	}
}
