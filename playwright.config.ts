import { defineConfig, devices } from "@playwright/test";

const origin = "http://127.0.0.1:4173";
const baseURL = `${origin}/nothing-personal/`;

export default defineConfig({
	testDir: "./e2e",
	forbidOnly: Boolean(process.env.CI),
	use: { baseURL },
	projects: [
		{ name: "chromium", use: { ...devices["Desktop Chrome"] } },
		{ name: "webkit", use: { ...devices["Desktop Safari"] } },
	],
	webServer: {
		command: "pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort",
		url: baseURL,
	},
});
