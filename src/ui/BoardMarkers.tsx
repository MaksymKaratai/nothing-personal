const markerDesigns = [
	{ name: "Triangle", ink: "#a74938", shape: "M0 -15L15 12H-15Z" },
	{
		name: "Square",
		ink: "#286e72",
		shape:
			"M-10 -13H10Q13 -13 13 -10V10Q13 13 10 13H-10Q-13 13 -13 10V-10Q-13 -13 -10 -13Z",
	},
	{ name: "Diamond", ink: "#8a620f", shape: "M0 -16L16 0L0 16L-16 0Z" },
	{ name: "Hexagon", ink: "#69599f", shape: "M0 -16L14 -8V8L0 16L-14 8V-8Z" },
	{
		name: "Star",
		ink: "#38699d",
		shape: "M0 -16L5 -6H16L8 2L11 13L0 7L-11 13L-8 2L-16 -6H-5Z",
	},
	{
		name: "Cross",
		ink: "#497045",
		shape: "M-5 -15H5V-5H15V5H5V15H-5V5H-15V-5H-5Z",
	},
] as const;

export function markerDesign(marker: string) {
	const index = Number(marker.replace(/^token-/u, "")) - 1;
	return markerDesigns[index] ?? markerDesigns[0];
}

export function MarkerSwatch({ marker }: Readonly<{ marker: string }>) {
	const style = markerDesign(marker);
	return (
		<svg
			aria-hidden="true"
			className="metro-marker-swatch"
			viewBox="-28 -28 56 56"
		>
			<circle r="27" fill={style.ink} />
			<path d={style.shape} fill="#fff8e3" />
		</svg>
	);
}

export function markerName(marker: string): string {
	return markerDesign(marker).name;
}
