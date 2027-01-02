import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PLAYWRIGHT_PORT ?? "4173");
const origin = `http://127.0.0.1:${port}`;
const diagnosticsPort = port + 1;
const baseURL = `${origin}/nothing-personal/`;

export default defineConfig({
	testDir: "./e2e",
	// A single mesh case already runs six browser contexts and 15 RTC links.
	workers: 2,
	forbidOnly: Boolean(process.env.CI),
	use: { baseURL },
	projects: [
		{ name: "chromium", use: { ...devices["Desktop Chrome"] } },
		{ name: "webkit", use: { ...devices["Desktop Safari"] } },
	],
	webServer: [
		{
			command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`,
			url: baseURL,
		},
		{
			command: `pnpm exec vite --host 127.0.0.1 --port ${diagnosticsPort} --strictPort`,
			url: `http://127.0.0.1:${diagnosticsPort}/nothing-personal/`,
		},
	],
});
