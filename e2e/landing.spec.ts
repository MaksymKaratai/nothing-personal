import { expect, test } from "@playwright/test";

const projectPath = "/nothing-personal/";

for (const width of [1280, 320]) {
	test(`renders the production landing page at ${width}px`, async ({
		page,
	}) => {
		const errors: Error[] = [];
		page.on("pageerror", (error) => errors.push(error));
		await page.setViewportSize({ width, height: 800 });
		await page.emulateMedia({ reducedMotion: "reduce" });
		const response = await page.goto("./");

		expect(response?.ok()).toBe(true);
		expect(new URL(page.url()).pathname).toBe(projectPath);
		await expect(page).toHaveTitle("Nothing Personal");
		await expect(
			page.getByRole("heading", { name: "Nothing Personal" }),
		).toBeVisible();
		await expect(
			page.getByText("Buy the city. Bankrupt your friends."),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Create game" }),
		).toBeEnabled();
		await expect(
			page.getByRole("button", { name: "Join game" }),
		).toBeDisabled();
		await expect(
			page.getByText(
				"Create a pass-and-play game on this device. Online joining is still in development.",
			),
		).toBeVisible();

		const board = page.getByRole("img", { name: /Metro Market game board/ });
		await expect(board).toBeVisible();
		const boardUrl = await board.evaluate(async (image: HTMLImageElement) => {
			await image.decode();
			return image.currentSrc;
		});
		expect(new URL(boardUrl).pathname).toMatch(
			/^\/nothing-personal\/assets\/.*\.svg$/,
		);
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBe(width);
		expect(errors).toEqual([]);
	});
}
