// Encode only JSON data and sort every object's keys independently of locale.
export function canonical(value: unknown): string {
	const ancestors = new Set<object>();
	const encode = (item: unknown): string => {
		if (
			item === null ||
			typeof item === "boolean" ||
			typeof item === "string"
		) {
			return JSON.stringify(item);
		}
		if (typeof item === "number" && Number.isFinite(item)) {
			return JSON.stringify(item);
		}
		if (typeof item !== "object" || item === null) {
			throw new TypeError("Canonical data must be valid JSON");
		}
		if (
			!Array.isArray(item) &&
			Object.getPrototypeOf(item) !== Object.prototype &&
			Object.getPrototypeOf(item) !== null
		) {
			throw new TypeError("Canonical data requires plain JSON objects");
		}
		if (ancestors.has(item)) {
			throw new TypeError("Canonical data cannot contain cycles");
		}
		ancestors.add(item);
		let encoded: string;
		if (Array.isArray(item)) {
			encoded = `[${Array.from(item, encode).join(",")}]`;
		} else {
			const properties = item as Record<string, unknown>;
			encoded = `{${Object.keys(properties)
				.sort()
				.map((key) => `${JSON.stringify(key)}:${encode(properties[key])}`)
				.join(",")}}`;
		}
		ancestors.delete(item);
		return encoded;
	};
	return encode(value);
}

export async function digest(value: unknown): Promise<string> {
	const bytes = new TextEncoder().encode(canonical(value));
	const result = await globalThis.crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(result), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
}
