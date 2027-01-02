import { globSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync, Visitor } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const sources = {
	main: [
		"application",
		"content",
		"domain",
		"session",
		"storage",
		"transport",
		"ui",
	],
	content: ["content"],
	domain: ["content", "domain"],
	application: ["application", "content", "domain"],
	session: ["application", "content", "domain", "session"],
	storage: ["application", "domain", "storage"],
	transport: ["session", "transport"],
	ui: ["application", "session", "ui"],
};
const packages = {
	main: ["react", "react-dom/client"],
	content: ["zod"],
	domain: [],
	application: ["zod"],
	session: ["zod"],
	storage: [],
	transport: ["peerjs"],
	ui: ["react"],
};
const code = /\.[cm]?[jt]sx?$/u;
const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const metroMarket = `content${sep}metro-market${sep}v0.3${sep}`;
const violations = [];

for (const file of globSync("src/**/*", { cwd: root })) {
	if (!code.test(file) || testFile.test(file)) continue;
	const layer = file === `src${sep}main.tsx` ? "main" : file.split(sep)[1];
	if (!Object.hasOwn(sources, layer)) {
		violations.push(`${file}: place production code in a named layer`);
		continue;
	}

	const { errors, program } = parseSync(
		file,
		readFileSync(resolve(root, file), "utf8"),
	);
	if (errors.length > 0) {
		violations.push(
			`${file}: ${errors.map(({ message }) => message).join("; ")}`,
		);
		continue;
	}

	function checkSource(source) {
		if (source?.type !== "Literal" || typeof source.value !== "string") {
			violations.push(
				`${file}: use a literal module specifier so its layer can be checked`,
			);
			return;
		}
		if (!isAllowed(file, layer, source.value)) {
			violations.push(
				`${file}: ${layer} cannot import or re-export ${JSON.stringify(source.value)}`,
			);
		}
	}

	new Visitor({
		ImportDeclaration: ({ source }) => checkSource(source),
		ExportNamedDeclaration: ({ source }) => {
			if (source) checkSource(source);
		},
		ExportAllDeclaration: ({ source }) => checkSource(source),
		ImportExpression: ({ source }) => checkSource(source),
		TSImportType: ({ source }) => checkSource(source),
		TSExternalModuleReference: ({ expression }) => checkSource(expression),
		CallExpression: ({ callee, arguments: args }) => {
			if (callee.type === "Identifier" && callee.name === "require") {
				checkSource(args[0]);
			}
			if (
				callee.type === "MemberExpression" &&
				callee.object.type === "MetaProperty" &&
				(callee.property.name === "glob" || callee.property.value === "glob")
			) {
				violations.push(
					`${file}: use explicit imports instead of import.meta.glob`,
				);
			}
		},
	}).visit(program);
}

if (violations.length > 0) {
	console.error(violations.sort().join("\n"));
	process.exitCode = 1;
} else {
	console.log("Source import boundaries verified");
}

function isAllowed(file, layer, specifier) {
	if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
		return packages[layer].includes(specifier);
	}

	const [pathname] = specifier.split(/[?#]/u, 1);
	const target = relative(root, resolve(root, dirname(file), pathname));
	if (
		testFile.test(target) ||
		target.endsWith(".test") ||
		target.endsWith(".spec")
	)
		return false;

	const [directory, targetLayer] = target.split(sep);
	if (directory === "src") return sources[layer].includes(targetLayer);
	if (layer === "content") {
		return (
			target.startsWith(`${metroMarket}data${sep}`) &&
			extname(target) === ".json"
		);
	}
	return (
		layer === "ui" &&
		target.startsWith(`${metroMarket}art${sep}`) &&
		extname(target) === ".svg"
	);
}
