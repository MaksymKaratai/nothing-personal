export type PeerId = string;
export type MessageListener = (sender: PeerId, message: unknown) => void;

export interface Transport {
	discover(rendezvous: string): Promise<PeerId>;
	connect(peer: PeerId): Promise<void>;
	send(peer: PeerId, message: unknown): Promise<void>;
	onMessage(listener: MessageListener): () => void;
	reconnect(peer: PeerId): Promise<void>;
	close(peer?: PeerId): void;
}
