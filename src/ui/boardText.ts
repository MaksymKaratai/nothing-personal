const formatter = new Intl.NumberFormat("en");

export function credits(amount: number): string {
	return `${formatter.format(amount)} ${amount === 1 ? "credit" : "credits"}`;
}

export function tileNumber(index: number): string {
	return String(index).padStart(2, "0");
}
