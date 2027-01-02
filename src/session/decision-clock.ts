export interface DecisionClock {
	nowMs(): number;
	schedule(delayMs: number, run: () => void): () => void;
}

export type DecisionCheckpoint = Readonly<{
	generation: number;
	remainingMs: number;
}>;

export const monotonicClock: DecisionClock = {
	nowMs: () => performance.now(),
	schedule(delayMs, run) {
		const timeout = setTimeout(run, delayMs);
		return () => clearTimeout(timeout);
	},
};
