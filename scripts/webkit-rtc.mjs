import { webkit } from "@playwright/test";

const browser = await webkit.launch();
try {
	const page = await browser.newPage();
	await page.route("https://probe.invalid/", (route) =>
		route.fulfill({
			contentType: "text/html",
			body: "<title>RTC check</title>",
		}),
	);
	await page.goto("https://probe.invalid/");
	const available = await page.evaluate(
		() => typeof RTCPeerConnection === "function",
	);
	console.log("Linux WebKit RTCPeerConnection available:", available);
	// Only a missing API selects the non-WebRTC subset on Linux. Other
	// failures must stop CI. The macOS job always runs all WebKit tests.
	if (!available) process.exitCode = 42;
} finally {
	await browser.close();
}
