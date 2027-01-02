import { readFile } from "node:fs/promises";
import {
	expect,
	type Locator,
	type Page,
	type TestInfo,
	test,
} from "@playwright/test";

const fixturePort = Number(process.env.PLAYWRIGHT_PORT ?? "4173") + 1;
const fixtureUrl = `http://127.0.0.1:${fixturePort}/nothing-personal/e2e/local-fixtures.html`;

function promptEvidence(testInfo: TestInfo) {
	const observations: {
		prompt: string;
		durationMs: number;
		completed: boolean;
	}[] = [];
	return {
		async time<T>(prompt: string, act: () => Promise<T>): Promise<T> {
			const start = performance.now();
			let completed = false;
			try {
				const result = await test.step(prompt, act);
				completed = true;
				return result;
			} finally {
				observations.push({
					prompt,
					durationMs: Math.round(performance.now() - start),
					completed,
				});
			}
		},
		async attach() {
			await testInfo.attach("local-prompt-observations", {
				contentType: "application/json",
				body: JSON.stringify(
					{ browser: testInfo.project.name, observations },
					null,
					2,
				),
			});
		},
	};
}

async function fillPlayer(page: Page, index: number, name: string) {
	await page
		.getByRole("textbox", { name: `Player ${index} name`, exact: index !== 1 })
		.fill(name);
	await page.getByRole("checkbox", { name: `Ready player ${index}` }).check();
}

async function keyboardFocus(
	page: Page,
	target: Locator,
	tab: "Tab" | "Alt+Tab",
) {
	await expect(target).toBeEnabled();
	for (let i = 0; i < 75; i++) {
		if (await target.evaluate((element) => document.activeElement === element))
			return;
		await page.keyboard.press(tab);
	}
	throw new Error("Could not reach the control by keyboard.");
}

async function keyboardActivate(
	page: Page,
	target: Locator,
	tab: "Tab" | "Alt+Tab",
) {
	await keyboardFocus(page, target, tab);
	await page.keyboard.press("Enter");
}

test("the production lobby validates settings, names, readiness and seat cap", async ({
	page,
}) => {
	await page.goto("./");
	await page.getByRole("button", { name: "Create game" }).click();
	await expect(page).toHaveURL(/#\/local$/u);
	await expect(page.getByRole("button", { name: "Start game" })).toBeDisabled();
	await page.getByLabel("Player cap").selectOption("2");
	await expect(page.getByRole("button", { name: "Add player" })).toBeDisabled();
	await fillPlayer(page, 1, "Ada");
	await page
		.getByRole("textbox", { name: "Player 2 name", exact: true })
		.fill(" ada ");
	await expect(page.getByText("Choose a unique player name.")).toHaveCount(2);
	await expect(
		page.getByRole("checkbox", { name: "Ready player 2" }),
	).toBeDisabled();
	await fillPlayer(page, 2, "Bram");
	await expect(page.getByRole("button", { name: "Start game" })).toBeEnabled();
	for (const invalid of ["", "0", "1.5", "3601"]) {
		await page.getByLabel("Purchase timeout (seconds)").fill(invalid);
		await expect(page.getByLabel("Purchase timeout (seconds)")).toHaveAttribute(
			"aria-invalid",
			"true",
		);
		await expect(
			page.getByRole("button", { name: "Start game" }),
		).toBeDisabled();
	}
	await page.getByLabel("Purchase timeout (seconds)").fill("90");
	await expect(page.getByText("0 of 2 ready")).toBeVisible();
	await expect(
		page.getByLabel("Marker for player 2").getByRole("option").first(),
	).toBeDisabled();
});

test("opens a 90-second purchase, pauses for the host, restores the clock and resolves competing bids", async ({
	page,
}) => {
	// Freeze wall time so browser scheduling cannot consume a decision deadline.
	const start = new Date("2026-01-01T00:00:00Z");
	await page.clock.install({ time: start });
	await page.clock.pauseAt(new Date(start.getTime() + 60_000));
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto(fixtureUrl);
	await page.getByRole("button", { name: "Create game" }).click();
	await page.getByLabel("Purchase timeout (seconds)").fill("90");
	await page.getByRole("button", { name: "Add player" }).click();
	await fillPlayer(page, 1, "Ada");
	await fillPlayer(page, 2, "Bram");
	await fillPlayer(page, 3, "Cass");
	await page.getByRole("button", { name: "Start game" }).click();
	await page.getByRole("button", { name: "Roll d20" }).click();
	const purchaseClock = page.getByRole("timer", {
		name: "Purchase time",
		exact: true,
	});
	await expect(purchaseClock).toContainText("1:30");
	const rollAnnouncement = page
		.getByRole("status")
		.filter({ hasText: "Rolled 1 on a d20" });
	await expect(rollAnnouncement).toBeVisible();
	await expect(rollAnnouncement).toHaveAttribute("aria-live", "polite");
	await page.clock.fastForward(15_000);
	await expect(purchaseClock).toContainText("1:15");
	await page.getByText("Local host controls", { exact: true }).click();
	await page.getByRole("button", { name: "Simulate host loss" }).click();
	await expect(
		page.getByRole("heading", { name: "Host disconnected" }),
	).toBeVisible();
	const frozen = await purchaseClock.locator("strong").innerText();
	await expect(page.getByRole("button", { name: "Buy permit" })).toBeDisabled();
	await page
		.getByLabel("Play as", { exact: true })
		.selectOption({ label: "Bram" });
	await page.getByRole("button", { name: "Take host responsibility" }).click();
	await expect(page.getByText("You volunteered.")).toBeVisible();
	await page.clock.fastForward(118_000);
	await expect(purchaseClock).toContainText(frozen);
	await expect(
		page.getByRole("heading", { name: "Host disconnected" }),
	).toBeVisible();
	await page.clock.fastForward(2_000);
	await expect(
		page.getByText("Bram took host responsibility. Play resumed."),
	).toBeVisible();
	await expect(purchaseClock).toContainText(frozen);
	await page.getByRole("button", { name: "Play as Ada" }).click();
	await page.getByRole("button", { name: "Buy permit" }).click();
	await page.getByRole("button", { name: "End turn" }).click();
	await page.getByRole("button", { name: "Roll d20" }).click();
	await expect(purchaseClock).toContainText("1:30");
	await page.clock.runFor(1); // settle the reduced-motion presentation timer
	await page.getByRole("button", { name: "Decline and auction" }).click();
	const auctionClock = page.getByRole("timer", {
		name: "Auction time",
		exact: true,
	});
	await expect(auctionClock).toContainText("0:20");
	await page.clock.fastForward(9_000);
	await page
		.getByRole("button", { name: "Bid 10 credits", exact: true })
		.click();
	await expect(auctionClock).toContainText("0:20");
	await page
		.getByLabel("Play as", { exact: true })
		.selectOption({ label: "Cass" });
	await page
		.getByRole("button", { name: "Bid 15 credits", exact: true })
		.click();
	await page.getByRole("button", { name: "Pass", exact: true }).click();
	await page.clock.fastForward(20_000);
	await expect(auctionClock).toHaveCount(0);
	await expect(
		page.getByRole("heading", { name: "After arrival" }),
	).toBeVisible();
});

for (const focusOutside of [false, true]) {
	test(`timer expiry restores the purchase focus and ${focusOutside ? "keeps focus outside the auction" : "restores the auction focus"}`, async ({
		page,
	}, info) => {
		await page.clock.install();
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto(`${fixtureUrl}?fixture=stacked`);
		await page.getByRole("button", { name: "Roll d20" }).press("Enter");
		const actions = page.getByRole("heading", { name: "Table actions" });
		const purchase = page.getByRole("region", { name: "Purchase offer" });
		const permitIcon = await page
			.locator('[data-board-tile="1"] image')
			.getAttribute("href");
		if (!permitIcon) throw new Error("Missing Lockside Café icon");
		const buy = purchase.getByRole("button", { name: "Buy permit" });
		await expect(buy).toBeEnabled();
		await expect(purchase.locator("img")).toHaveAttribute("src", permitIcon);
		await expect(
			purchase.getByText("80 credits", { exact: true }),
		).toBeVisible();
		await buy.focus();
		await expect(buy).toBeFocused();
		if (!focusOutside) {
			await purchase.screenshot({
				path: info.outputPath("purchase-offer.png"),
			});
		}

		const phase = page.locator(".local-phase");
		await expect(phase).toHaveAttribute("role", "status");
		await expect(phase).toHaveAttribute("aria-live", "polite");
		await expect(phase).toContainText("Purchase decision");
		const original = await phase.elementHandle();
		await page.clock.fastForward(60_000);
		await expect(phase).toContainText("Open auction");
		expect(await original.evaluate((node) => node.isConnected)).toBe(true);
		const auction = page.getByRole("region", { name: "Live auction" });
		await expect(auction.locator("img")).toHaveAttribute("src", permitIcon);
		await expect(auction.getByText("No bids yet")).toBeVisible();
		await expect(actions).toBeFocused();
		const nextFocus = focusOutside
			? page.getByLabel("Play as", { exact: true })
			: auction.getByRole("button", { name: "Bid 10 credits", exact: true });
		await nextFocus.focus();
		await expect(nextFocus).toBeFocused();
		if (!focusOutside) {
			await auction.screenshot({ path: info.outputPath("live-auction.png") });
		}

		await page.clock.fastForward(20_000);
		await expect(phase).toContainText("After the roll");
		await expect(auction).toHaveCount(0);
		await expect(page.getByRole("button", { name: "End turn" })).toBeEnabled();
		await expect(focusOutside ? nextFocus : actions).toBeFocused();
	});
}

test("plays and replays the same two-seat game via keyboard with images disabled", async ({
	page,
	browserName,
}, testInfo) => {
	const evidence = promptEvidence(testInfo);
	try {
		await page.route("**/*", (route) =>
			route.request().resourceType() === "image"
				? route.abort()
				: route.continue(),
		);
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto(fixtureUrl);
		const tab =
			browserName === "webkit" && process.platform === "darwin"
				? "Alt+Tab"
				: "Tab";
		const button = (name: string) =>
			page.getByRole("button", { name, exact: true });
		const activate = (name: string) =>
			keyboardActivate(page, button(name), tab);
		await evidence.time("Open lobby", async () => {
			await activate("Create game");
			await expect(
				page.getByRole("heading", { name: "Set the table" }),
			).toBeVisible();
		});
		await evidence.time("Set up seats and round limit", async () => {
			await keyboardFocus(
				page,
				page.getByRole("textbox", { name: "Player 1 name" }),
				tab,
			);
			await page.keyboard.insertText("Ada");
			await keyboardFocus(
				page,
				page.getByRole("textbox", { name: "Player 2 name" }),
				tab,
			);
			await page.keyboard.insertText("Bram");
			await keyboardFocus(page, page.getByLabel("Round limit"), tab);
			await page.keyboard.press("Home");
			await page.keyboard.press("Shift+End");
			await page.keyboard.insertText("1");
			for (const index of [1, 2]) {
				await keyboardFocus(
					page,
					page.getByRole("checkbox", { name: `Ready player ${index}` }),
					tab,
				);
				await page.keyboard.press("Space");
			}
			await expect(button("Start game")).toBeEnabled();
		});
		await evidence.time("Start match", async () => {
			await activate("Start game");
			await expect(button("Roll d20")).toBeEnabled();
		});
		for (const seat of [1, 2]) {
			await evidence.time(`Seat ${seat}: Roll`, async () => {
				await activate("Roll d20");
				await expect(button("Buy permit")).toBeEnabled();
				const roll = seat === 1 ? 1 : 3;
				const announcement = page
					.getByRole("status")
					.filter({ hasText: `Rolled ${roll} on a d20` });
				await expect(announcement).toBeVisible();
				await expect(announcement).toHaveAttribute("aria-live", "polite");
			});
			await evidence.time(`Seat ${seat}: Purchase`, async () => {
				await activate("Buy permit");
				await expect(button("End turn")).toBeEnabled();
			});
			await evidence.time(`Seat ${seat}: End turn`, async () => {
				await activate("End turn");
				if (seat === 1) {
					await expect(button("Roll d20")).toBeEnabled();
				} else {
					await expect(
						page.getByRole("heading", { name: "Final ranking" }),
					).toBeFocused();
					await page.keyboard.press(tab);
					await expect(button("Export match log")).toBeFocused();
				}
			});
		}
		await evidence.time("Export and verify final ranking", async () => {
			const downloadReady = page.waitForEvent("download");
			await activate("Export match log");
			const download = await downloadReady;
			const file = await download.path();
			const log = JSON.parse(await readFile(file, "utf8"));
			expect(log.settings.roundLimit).toBe(1);
			expect(log).not.toHaveProperty("deckOrder");
			expect(
				log.entries.map(
					(entry: { action: { kind: string } }) => entry.action.kind,
				),
			).toEqual([
				"roll",
				"buyPermit",
				"endTurn",
				"roll",
				"buyPermit",
				"endTurn",
			]);
			for (const entry of log.entries) {
				expect(entry).not.toHaveProperty("outcomes");
				expect(entry).not.toHaveProperty("intent");
				for (const event of entry.events) {
					expect(event.kind).not.toBe("deckReshuffled");
					expect(event).not.toHaveProperty("obligation.continuation");
				}
			}
			const scored = log.entries.at(-1)?.events.at(-1);
			expect(scored).toMatchObject({
				kind: "matchScored",
				result: {
					rankings: [
						{ rank: 1, netWorth: 1010 },
						{ rank: 2, netWorth: 1002 },
					],
				},
			});
			const replayed = await page.evaluate(
				(room: string) => window.replayLocalFixture(room),
				log.room,
			);
			expect(replayed).toEqual(scored.result);
		});
		await evidence.time("Return to lobby", async () => {
			await activate("Return to lobby");
			await expect(
				page.getByRole("heading", { name: "Set the table" }),
			).toBeVisible();
		});
	} finally {
		await evidence.attach();
	}
});

test("announces an event and the resulting balance change", async ({
	page,
	browserName,
}, testInfo) => {
	const evidence = promptEvidence(testInfo);
	try {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto(`${fixtureUrl}?fixture=event`);
		const phase = page.locator(".local-phase");
		await expect(phase).toHaveAttribute("aria-atomic", "true");
		await expect(phase).toContainText("Before the roll");
		await page.getByRole("button", { name: "Roll d20" }).click();
		await expect(
			page.getByRole("heading", { name: "Library Grant" }),
		).toBeVisible();
		await expect(
			page
				.getByRole("status")
				.filter({ hasText: "Balance increased by 45 credits." }),
		).toBeVisible();
		await expect(phase).toContainText("Library Grant");
		await expect(phase).toContainText("Balance increased by 45 credits.");
		await expect(page.getByRole("button", { name: "End turn" })).toBeDisabled();
		await evidence.time("Acknowledge revealed event", async () => {
			const tab =
				browserName === "webkit" && process.platform === "darwin"
					? "Alt+Tab"
					: "Tab";
			await keyboardActivate(
				page,
				page.getByRole("button", { name: "Continue", exact: true }),
				tab,
			);
			await expect(
				page.getByRole("heading", { name: "Table actions" }),
			).toBeFocused();
			await page.keyboard.press(tab);
			await expect(
				page.getByRole("button", { name: "End turn" }),
			).toBeFocused();
		});
	} finally {
		await evidence.attach();
	}
});
