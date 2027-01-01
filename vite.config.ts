import { defineConfig } from "vite";

export default defineConfig({
	base: "/nothing-personal/",
	build: {
		license: { fileName: "third-party-licenses.md" },
	},
});
