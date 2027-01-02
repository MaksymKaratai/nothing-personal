import { expect, type Locator, type Page, test } from "@playwright/test";

const names = [
	"Alexandria Cypress Montgomery the Third",
	"Beatrice Juniper Whitley of the Riverside",
	"ChristopherThornfieldOfTheObservatory",
	"Daria Westgate of the Lantern Market",
	"Emerson Northcairn of the Garden District",
	"Felicity Goldenfield by the Canal",
];

async function openTable(page: Page) {
	await page.goto("./");
	await page.getByRole("button", { name: "Create game" }).click();
	for (let seat = 2; seat < names.length; seat += 1) {
		await page.getByRole("button", { name: "Add player" }).click();
	}
	for (const [index, name] of names.entries()) {
		const seat = index + 1;
		await page
			.getByRole("textbox", { name: new RegExp(`^Player ${seat} name`) })
			.fill(name);
		await page.getByRole("checkbox", { name: `Ready player ${seat}` }).check();
	}
	await page.getByRole("button", { name: "Start game" }).click();
	await expect(
		page.getByRole("heading", { name: "City map", exact: true }),
	).toBeVisible();
}

async function assertCluster(page: Page) {
	const cluster = page.locator('[data-board-cluster="0"] [data-board-marker]');
	await expect(cluster).toHaveCount(6);
	const shapes = await cluster.evaluateAll((markers) =>
		markers.map((marker) => marker.getAttribute("data-marker-shape")),
	);
	expect(new Set(shapes).size).toBe(6);
	const roster = page.locator("#metro-tile-details").getByRole("list");
	for (const name of names) await expect(roster.getByText(name)).toBeVisible();
}

async function assertNoHorizontalScroll(page: Page) {
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
		await page.evaluate(() => document.documentElement.clientWidth),
	);
}

function luminance(color: string) {
	const components = color.match(/\d+(?:\.\d+)?/gu);
	if (!components || components.length < 3)
		throw new Error(`Expected a computed RGB color, received ${color}`);
	const channels = components.slice(0, 3).map((component) => {
		const value = Number(component) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	return channels.reduce(
		(sum, channel, index) =>
			sum + channel * ([0.2126, 0.7152, 0.0722][index] ?? 0),
		0,
	);
}

function contrastRatio(foreground: string, background: string) {
	const first = luminance(foreground);
	const second = luminance(background);
	return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

async function assertTextContrast(locator: Locator) {
	const { foreground, background } = await locator.evaluate((element) => {
		for (
			let layer: Element | null = element;
			layer;
			layer = layer.parentElement
		) {
			const background = getComputedStyle(layer).backgroundColor;
			if (background !== "rgba(0, 0, 0, 0)")
				return { foreground: getComputedStyle(element).color, background };
		}
		throw new Error("Text has no background color");
	});
	expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
}

async function assertFocusIndicator(control: Locator, surrounding: Locator) {
	await expect(control).toBeFocused();
	await expect(control).toHaveCSS("outline-style", "solid");
	const outline = await control.evaluate((element) => {
		const style = getComputedStyle(element);
		return { color: style.outlineColor, width: parseFloat(style.outlineWidth) };
	});
	const background = await surrounding.evaluate(
		(element) => getComputedStyle(element).backgroundColor,
	);
	expect(outline.width).toBeGreaterThanOrEqual(2);
	expect(contrastRatio(outline.color, background)).toBeGreaterThanOrEqual(3);
}

async function assertTargets(controls: Locator, minimum: number) {
	const sizes = await controls.evaluateAll((elements) =>
		elements.map((element) => {
			const { width, height } = element.getBoundingClientRect();
			return { text: element.textContent, width, height };
		}),
	);
	expect(sizes.length).toBeGreaterThan(0);
	for (const { text, width, height } of sizes) {
		expect(width, `${text} target width`).toBeGreaterThanOrEqual(minimum);
		expect(height, `${text} target height`).toBeGreaterThanOrEqual(minimum);
	}
}

async function undersizedHitRegions(
	map: Locator,
	footprint: readonly (readonly [number, number])[],
) {
	return map.locator(".metro-map-hit").evaluateAll((paths, offsets) => {
		if (paths.length !== 30) throw new Error("Expected 30 map hit regions");
		return paths.flatMap((element, index) => {
			if (!(element instanceof SVGPathElement))
				throw new Error("Missing tile path");
			const matrix = element.getScreenCTM();
			if (!matrix) throw new Error("Tile has no viewport transform");
			const angle = (index * Math.PI) / 15;
			const center = new DOMPoint(
				1500 + 1267.5 * Math.sin(angle),
				1500 - 1267.5 * Math.cos(angle),
			).matrixTransform(matrix);
			const inverse = matrix.inverse();
			return offsets.every(([x, y]) =>
				element.isPointInFill(
					new DOMPoint(center.x + x, center.y + y).matrixTransform(inverse),
				),
			)
				? []
				: [index];
		});
	}, footprint);
}

test("tablet landscape map supports hit regions, keyboard selection, zoom, drag and reset", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1024, height: 768 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await openTable(page);
	await assertCluster(page);
	await assertNoHorizontalScroll(page);
	const map = page.getByRole("application", { name: /City map/ });
	const detail = page.locator("#metro-tile-details");
	const zoomIn = page.getByRole("button", { name: "Zoom in" });
	const zoomOut = page.getByRole("button", { name: "Zoom out" });
	const reset = page.getByRole("button", { name: "Reset", exact: true });
	const camera = page.locator("[data-board-camera]");
	await expect(map).toHaveAttribute("viewBox", "0 0 3000 3000");
	await expect(zoomOut).toBeDisabled();
	await expect(reset).toBeDisabled();
	await expect(zoomIn).toBeEnabled();
	await expect(zoomIn).toBeInViewport({ ratio: 1 });
	await page.screenshot({
		path: info.outputPath("board-landscape.png"),
		fullPage: true,
	});
	const svgMap = page.locator(".metro-map-svg");
	await svgMap.scrollIntoViewIfNeeded();
	const bounds = await svgMap.boundingBox();
	if (!bounds) throw new Error("Map has no bounds");
	await page.mouse.click(
		bounds.x + bounds.width * 0.75,
		bounds.y + bounds.height * 0.845,
	);
	await expect(
		detail.getByRole("heading", { name: "Solar Cooperative" }),
	).toBeVisible();
	await expect(detail.getByText("130 credits", { exact: true })).toBeVisible();
	await map.press("ArrowRight");
	await assertFocusIndicator(map, page.locator(".metro-board-viewport"));
	await expect(
		detail.getByRole("heading", { name: "Copper Kitchen" }),
	).toBeVisible();
	const board = page.getByRole("region", { name: "City map" });
	const selection = board.getByRole("status");
	await expect(selection).toHaveAttribute("aria-live", "polite");
	await expect(selection).toHaveAttribute("aria-atomic", "true");
	await expect(selection).toHaveText("Selected space 13 Copper Kitchen");
	await expect(
		board.getByRole("listitem").filter({ hasText: "Copper Kitchen" }),
	).toHaveAttribute("aria-current", "location");
	await map.press("Home");
	await expect(
		detail.getByRole("heading", { name: "Central Hub" }),
	).toBeVisible();
	await zoomIn.click();
	const zoomed = await camera.getAttribute("transform");
	expect(zoomed).toContain("scale(1.35)");
	await map.press("Shift+ArrowLeft");
	await expect(camera).not.toHaveAttribute("transform", zoomed ?? "");
	const panned = await camera.getAttribute("transform");
	await map.scrollIntoViewIfNeeded();
	const zoomedBounds = await map.boundingBox();
	if (!zoomedBounds) throw new Error("Zoomed map has no bounds");
	const dragX = zoomedBounds.x + zoomedBounds.width / 2;
	const dragY = zoomedBounds.y + zoomedBounds.height / 2;
	await page.mouse.move(dragX, dragY);
	await page.mouse.down();
	await page.mouse.move(dragX - 45, dragY - 45, { steps: 4 });
	await page.mouse.up();
	await expect(camera).not.toHaveAttribute("transform", panned ?? "");
	await expect(
		detail.getByRole("heading", { name: "Central Hub" }),
	).toBeVisible();
	await reset.click();
	await expect(camera).toHaveAttribute(
		"transform",
		"translate(1500 1500) scale(1) translate(-1500 -1500)",
	);
});

test("portrait tablet has an images-off text list with roving keyboard focus and wrapped names", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 768, height: 1024 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await openTable(page);
	await assertCluster(page);
	await page.screenshot({
		path: info.outputPath("board-portrait.png"),
		fullPage: true,
	});
	await page.addStyleTag({
		content: "img, svg image { visibility: hidden !important; }",
	});
	const board = page.getByRole("region", { name: "City map" });
	const listButton = board.getByRole("button", { name: "Tile list" });
	const list = board.getByRole("list", { name: "Metro Market spaces" });
	const map = board.getByRole("application", { name: /City map/ });
	const snapshot = await board.ariaSnapshot();
	const listPosition = snapshot.indexOf('list "Metro Market spaces"');
	const mapPosition = snapshot.indexOf('application "City map.');
	expect(listPosition).toBeGreaterThanOrEqual(0);
	expect(listPosition).toBeLessThan(mapPosition);
	await expect(list).toHaveAttribute("start", "0");
	await expect(list.locator(".metro-list-index")).toHaveText(
		Array.from({ length: 30 }, (_, index) => String(index).padStart(2, "0")),
	);
	await expect(list.getByRole("button")).toHaveCount(0);
	await expect(list.getByRole("listitem").first()).toContainText("Central Hub");
	await expect(list.getByRole("listitem").nth(1)).toContainText("80 credits");
	await expect(list.getByRole("listitem").last()).toContainText(
		"Summit Observatory",
	);
	await listButton.press("Tab");
	await expect(map).toBeFocused();
	await listButton.press("Enter");
	await expect(map).toHaveCount(0);
	await expect(list.getByRole("listitem")).toHaveCount(30);
	await page.keyboard.press("Tab");
	const hub = list.getByRole("button", { name: /Central Hub/ });
	await assertFocusIndicator(hub, board);
	for (const name of names) await expect(hub).toContainText(name);
	await page.keyboard.press("ArrowRight");
	const cafe = list.getByRole("button", { name: /Lockside Café/ });
	await expect(cafe).toBeFocused();
	await expect(cafe).toHaveAttribute("aria-pressed", "true");
	await expect(hub).toHaveAttribute("tabindex", "-1");
	await assertTextContrast(cafe.locator(".metro-list-info"));
	await assertTextContrast(hub.locator(".metro-list-info"));
	const detail = page.locator("#metro-tile-details");
	await expect(
		detail.getByRole("heading", { name: "Lockside Café" }),
	).toBeVisible();
	await expect(
		detail.getByRole("table", { name: "Potential rent in credits" }),
	).toBeVisible();
	await expect(detail.getByText("48 credits", { exact: true })).toBeVisible();
	await page.keyboard.press("End");
	await expect(
		list.getByRole("button", { name: /Summit Observatory/ }),
	).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await expect(hub).toBeFocused();
	await assertNoHorizontalScroll(page);
	await page.screenshot({
		path: info.outputPath("board-portrait-images-off.png"),
		fullPage: true,
	});
	// WebKit on macOS uses Option+Tab to reach native buttons without tabindex.
	await page.keyboard.press(
		info.project.name === "webkit" && process.platform === "darwin"
			? "Alt+Tab"
			: "Tab",
	);
	await expect(
		page.getByRole("button", { name: "View details" }),
	).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(detail).toBeFocused();
});

test("desktop shows the full board and zoom toolbar at 1440 × 900", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.emulateMedia({ reducedMotion: "reduce" });
	await openTable(page);
	await expect(
		page.getByRole("application", { name: /City map/ }),
	).toBeInViewport({ ratio: 1 });
	await expect(page.getByRole("button", { name: "Zoom in" })).toBeInViewport({
		ratio: 1,
	});
	await page.screenshot({
		path: info.outputPath("board-desktop.png"),
		fullPage: true,
	});
	await page.evaluate(() => window.scrollTo(0, 300));
	await expect(
		page.getByRole("application", { name: /City map/ }),
	).toBeInViewport({ ratio: 1 });
	await expect(page.getByRole("button", { name: "Zoom in" })).toBeInViewport({
		ratio: 1,
	});
});

test("map labels and table announcements meet text contrast at desktop size", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await openTable(page);
	await page.mouse.move(0, 0);
	const board = page.getByRole("region", { name: "City map" });
	const selection = board.getByRole("status");
	await assertTextContrast(selection.getByText("00", { exact: true }));
	await assertTextContrast(selection.getByText("Central Hub"));
	const announcements = page.locator(".local-turn-strip").getByRole("status");
	await assertTextContrast(announcements.filter({ hasText: /’s turn/ }));
	await assertTextContrast(announcements.filter({ hasText: "Awaiting roll" }));
	await expect(board.locator(".metro-map-type").first()).toBeVisible();
	const mapText = await board
		.locator("[data-board-tile]")
		.evaluateAll((tiles) =>
			tiles.flatMap((tile) => {
				const wedge = tile.querySelector("path");
				const dot = tile.querySelector(".metro-map-index-dot");
				const number = tile.querySelector(".metro-map-index-number");
				if (!wedge || !dot || !number)
					throw new Error("Incomplete tile artwork");
				return [
					[number, dot] as const,
					...Array.from(
						tile.querySelectorAll(".metro-map-type text"),
						(label) => [label, wedge] as const,
					),
				].map(([label, backing]) => ({
					tile: tile.id,
					label: label.textContent,
					foreground: getComputedStyle(label).fill,
					background: getComputedStyle(backing).fill,
				}));
			}),
		);
	for (const { tile, label, foreground, background } of mapText)
		expect(
			contrastRatio(foreground, background),
			`${tile}: ${label}`,
		).toBeGreaterThanOrEqual(4.5);
});

test.describe("touch board", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test("touch selects spaces on the map and through the tile list", async ({
		page,
	}) => {
		await openTable(page);
		const board = page.getByRole("region", { name: "City map" });
		await assertTargets(board.getByRole("button"), 44);
		const map = board.getByRole("application", { name: /City map/ });
		// The default wedges keep 24px touch circles within their separate hit regions.
		const circle = Array.from({ length: 24 }, (_, step) => {
			const angle = (step * Math.PI) / 12;
			return [12 * Math.cos(angle), 12 * Math.sin(angle)] as const;
		});
		expect(await undersizedHitRegions(map, circle)).toEqual([]);

		await map.scrollIntoViewIfNeeded();
		const bounds = await map.boundingBox();
		if (!bounds) throw new Error("Map has no bounds");
		await page.touchscreen.tap(
			bounds.x + bounds.width * 0.75,
			bounds.y + bounds.height * 0.845,
		);
		const details = page.locator("#metro-tile-details");
		await expect(
			details.getByRole("heading", { name: "Solar Cooperative" }),
		).toBeVisible();
		await board.getByRole("button", { name: "Zoom in" }).tap();
		const camera = board.locator("[data-board-camera]");
		await expect(camera).toHaveAttribute("transform", /scale\(1\.35\)/u);
		const square = [-12, 12].flatMap((x) =>
			[-12, 12].map((y) => [x, y] as const),
		);
		expect(await undersizedHitRegions(map, square)).toEqual([]);
		await board.getByRole("button", { name: "Reset", exact: true }).tap();
		await expect(camera).toHaveAttribute("transform", /scale\(1\)/u);

		await board.getByRole("button", { name: "Tile list" }).tap();
		const list = board.getByRole("list", { name: "Metro Market spaces" });
		await assertTargets(list.getByRole("button"), 44);
		await expect(
			list.getByRole("button", { name: /Solar Cooperative/ }),
		).toHaveAttribute("aria-pressed", "true");
		await list.getByRole("button", { name: /Canal Bookshop/ }).tap();
		await expect(
			details.getByRole("heading", { name: "Canal Bookshop" }),
		).toBeVisible();
		await board.getByRole("button", { name: "View details" }).tap();
		await expect(details).toBeFocused();
	});
});

test.describe("desktop at the layout viewport and pixel density of 200% zoom", () => {
	test.use({ viewport: { width: 720, height: 500 }, deviceScaleFactor: 2 });
	test("six-seat table stays within the viewport", async ({ page }, info) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await openTable(page);
		await assertCluster(page);
		await assertNoHorizontalScroll(page);
		await expect(page.getByRole("button", { name: "Roll d20" })).toBeVisible();
		await page.screenshot({
			path: info.outputPath("board-desktop-200-percent.png"),
			fullPage: true,
		});
	});
});

test("portrait keyboard users can reach decisions before the map", async ({
	page,
	browserName,
}) => {
	await page.setViewportSize({ width: 420, height: 840 });
	await openTable(page);
	const tab =
		browserName === "webkit" && process.platform === "darwin"
			? "Alt+Tab"
			: "Tab";
	await page.keyboard.press(tab);
	await expect(
		page.getByRole("button", { name: "Jump to decisions" }),
	).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("heading", { name: "Table actions" }),
	).toBeFocused();
	await page.keyboard.press(tab);
	const roll = page.getByRole("button", { name: "Roll d20" });
	await expect(roll).toBeFocused();
	await expect(roll).toBeInViewport({ ratio: 1 });
});

test("ordinary movement shows each step before the event reveal", async ({
	page,
}) => {
	const port = Number(process.env.PLAYWRIGHT_PORT ?? "4173") + 1;
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
	await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
	await page.goto(
		`http://127.0.0.1:${port}/nothing-personal/e2e/local-fixtures.html?fixture=event`,
	);
	const marker = (tile: number) =>
		page.locator(
			`[data-board-cluster="${tile}"] [data-board-marker="token-1"]`,
		);
	await page.getByRole("button", { name: "Roll d20" }).click();
	await expect(page.getByText("Rolled 2 on a d20")).toBeVisible();
	const event = page.getByRole("heading", { name: "Library Grant" });
	await expect(marker(0)).toBeVisible();
	for (const tile of [1, 2]) {
		await page.clock.runFor(55);
		await expect(marker(tile)).toBeVisible();
		await expect(event).toHaveCount(0);
	}
	await page.clock.runFor(30);
	await expect(event).toBeVisible();
});
