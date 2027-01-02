import { expect, type Page, test } from "@playwright/test";

const fixturePort = Number(process.env.PLAYWRIGHT_PORT ?? "4173") + 1;
const fixtureUrl = `http://127.0.0.1:${fixturePort}/nothing-personal/e2e/local-fixtures.html`;

async function openFixture(
	page: Page,
	fixture: "bidding" | "debt" | "inspection" | "trade",
) {
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto(`${fixtureUrl}?fixture=${fixture}`);
	await expect(
		page.getByRole("region", { name: "Table actions" }),
	).toBeVisible();
}

test("custom bids validate the amount, reserve the lead and keep every accepted bid", async ({
	page,
}) => {
	await openFixture(page, "bidding");
	const auction = page.getByRole("region", { name: "Live auction" });
	const input = auction.getByRole("textbox", { name: "Bid amount" });
	const place = auction.getByRole("button", { name: "Place bid" });
	for (const amount of ["9", "10.5", "1051"]) {
		await input.fill(amount);
		await expect(input).toHaveAttribute("aria-invalid", "true");
		await expect(place).toBeDisabled();
	}
	await input.fill("12");
	await place.click();
	await expect(auction.getByText("12 credits · Ada")).toBeVisible();
	await expect(auction.getByText("12 credits", { exact: true })).toHaveCount(2);

	await page
		.getByLabel("Play as", { exact: true })
		.selectOption({ label: "Bram" });
	await auction.getByRole("button", { name: "Pass", exact: true }).click();
	await auction
		.getByRole("button", { name: "Bid 17 credits", exact: true })
		.click();
	await expect(auction.getByText("17 credits · Bram")).toBeVisible();
	await expect(auction.getByRole("listitem")).toHaveText([
		"Ada 12 credits",
		"Bram 17 credits",
	]);
});

test("inspection can be paid or skipped", async ({ page }) => {
	await openFixture(page, "inspection");
	const panel = page.getByRole("region", { name: "Civic inspection" });
	await panel.getByRole("button", { name: "Pay 45 credits" }).click();
	await expect(
		page.getByRole("region", { name: "Your permits" }),
	).toContainText("1,005 credits");
	await expect(page.getByRole("button", { name: "Roll d20" })).toBeEnabled();

	await openFixture(page, "inspection");
	await panel.getByRole("button", { name: "Skip movement" }).click();
	await expect(page.getByRole("button", { name: "End turn" })).toBeEnabled();
	await expect(page.getByRole("button", { name: "Roll d20" })).toHaveCount(0);
	await expect(
		page.getByRole("region", { name: "Your permits" }),
	).toContainText("1,050 credits");
});

test("liquidation quotes settle the exact debt", async ({ page }) => {
	await openFixture(page, "debt");
	const debt = page.getByRole("region", { name: "Debt resolution" });
	const permits = page.getByRole("region", { name: "Your permits" });

	await expect(debt).toContainText("The bank");
	await expect(debt).toContainText("65 credits");
	await expect(debt).toContainText("40 credits");
	await expect(
		permits.getByRole("button", {
			name: /Sell to bank Canal Bookshop.*47 credits/,
		}),
	).toBeEnabled();
	await expect(
		permits.getByRole("button", { name: /Redeem East Tram/ }),
	).toHaveCount(0);

	await permits
		.getByRole("button", { name: /Sell stage Lockside Café.*32 credits/ })
		.click();
	await expect(debt).toContainText("8 credits");
	await permits
		.getByRole("button", { name: /Pledge Canal Bookshop.*47 credits/ })
		.click();
	await expect(debt).toHaveCount(0);
	await expect(permits).toContainText("39 credits");
	await expect(page.getByRole("button", { name: "End turn" })).toBeEnabled();
});

test("bankruptcy requires explicit confirmation and returns keyboard focus after cancellation", async ({
	page,
	browserName,
}) => {
	await openFixture(page, "debt");
	const declare = page.getByRole("button", { name: "Declare bankruptcy" });
	await declare.focus();
	await page.keyboard.press("Enter");

	const dialog = page.getByRole("dialog", { name: "Confirm bankruptcy" });
	await expect(dialog).toBeVisible();
	await expect(
		dialog.getByRole("button", { name: "Keep playing" }),
	).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	await expect(declare).toBeFocused();

	await page.keyboard.press("Enter");
	const tab =
		browserName === "webkit" && process.platform === "darwin"
			? "Alt+Tab"
			: "Tab";
	await page.keyboard.press(tab);
	await expect(
		dialog.getByRole("button", { name: "Confirm bankruptcy" }),
	).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(
		page.getByRole("region", { name: "Debt resolution" }),
	).toHaveCount(0);
	await expect(page.getByText("Bram wins.", { exact: true })).toBeVisible();
	await expect(
		page.getByRole("heading", { name: "Final ranking" }),
	).toBeFocused();
});

test("management shows the committed financing and stage options", async ({
	page,
}) => {
	await openFixture(page, "trade");
	const permits = page.getByRole("region", { name: "Your permits" });
	await expect(permits).toContainText("Canal District");
	await permits
		.getByRole("button", { name: /Upgrade Lockside Café.*65 credits/ })
		.click();
	await expect(permits).toContainText("Stage 1");
	await permits
		.getByRole("button", { name: /Pledge Canal Bookshop.*47 credits/ })
		.click();
	await expect(permits).not.toContainText("Canal District");
	await expect(
		permits.getByRole("button", { name: /Upgrade Lockside Café/ }),
	).toHaveCount(0);
	await expect(
		permits.getByRole("button", {
			name: /Sell stage Lockside Café.*32 credits/,
		}),
	).toBeEnabled();
	await permits
		.getByRole("button", { name: /Redeem Canal Bookshop.*57 credits/ })
		.click();
	await expect(permits).toContainText("Canal District");
	await expect(
		permits.getByRole("button", { name: /Upgrade Lockside Café/ }),
	).toBeEnabled();
});

test("a trade validates both sides and previews district and network changes through a counteroffer", async ({
	page,
}) => {
	await openFixture(page, "trade");
	const propose = page.getByRole("button", { name: "Propose trade" });
	await propose.click();
	await expect(
		page.getByRole("heading", { name: "New trade offer" }),
	).toBeFocused();
	await page.getByRole("button", { name: "Discard draft" }).click();
	await expect(propose).toBeFocused();
	await propose.press("Enter");

	const send = page.getByRole("button", { name: "Send trade offer" });
	await expect(send).toBeDisabled();
	await page.getByRole("textbox", { name: "Credits from Ada" }).fill("1.5");
	await expect(send).toBeDisabled();
	await page.getByRole("textbox", { name: "Credits from Ada" }).fill("12");

	await page.getByRole("checkbox", { name: "Canal Bookshop" }).check();
	await page.getByRole("checkbox", { name: "East Tram" }).check();
	await page.getByRole("checkbox", { name: "Solar Cooperative" }).check();
	await expect(
		page.getByText("Canal District → None", { exact: true }),
	).toBeVisible();
	await expect(page.getByText("1 → 0", { exact: true })).toHaveCount(2);
	await expect(page.getByText("0 → 1", { exact: true })).toHaveCount(2);
	await send.click();

	await expect(page.getByRole("button", { name: "Accept trade" })).toHaveCount(
		0,
	);
	await page.getByRole("button", { name: "Play as Bram" }).click();
	await page.getByRole("button", { name: "Counter trade" }).click();
	await expect(
		page.getByRole("heading", { name: "Edit counteroffer" }),
	).toBeFocused();
	await expect(
		page.getByRole("checkbox", { name: "Solar Cooperative" }),
	).toBeChecked();
	await page.getByRole("textbox", { name: "Credits from Bram" }).fill("7");
	await page.getByRole("button", { name: "Send counteroffer" }).click();

	await page.getByRole("button", { name: "Play as Ada" }).click();
	await page.getByRole("button", { name: "Accept trade" }).click();
	const permits = page.getByRole("region", { name: "Your permits" });
	await expect(
		permits.getByRole("button", { name: /Solar Cooperative/ }).first(),
	).toBeVisible();
	await expect(
		permits.getByRole("button", { name: /Canal Bookshop/ }),
	).toHaveCount(0);
	await expect(permits).toContainText("725 credits");
});

test("permit details lead to the viewer's projected actions only", async ({
	page,
}) => {
	await openFixture(page, "trade");
	const portfolio = page.getByRole("region", { name: "Your permits" });
	await portfolio.getByRole("button", { name: /^Canal Bookshop/ }).click();
	const manage = page
		.locator("#metro-tile-details")
		.getByRole("button", { name: "Manage Canal Bookshop" });
	await manage.press("Enter");
	await expect(
		page.locator('[id="permit-actions-P03"] button').first(),
	).toBeFocused();
	await portfolio
		.getByRole("button", { name: /Pledge Canal Bookshop/ })
		.click();
	await manage.press("Enter");
	await expect(
		portfolio.getByRole("button", { name: /Redeem Canal Bookshop/ }),
	).toBeFocused();
	await page
		.getByLabel("Play as", { exact: true })
		.selectOption({ label: "Bram" });
	await expect(page.locator("#metro-tile-details")).toContainText(
		"Canal Bookshop",
	);
	await expect(manage).toHaveCount(0);
});
