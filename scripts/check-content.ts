import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { validateArtwork } from "../src/content/art.ts";
import { content, contentDigest } from "../src/content/index.ts";

const svgInspector = `
import json
import sys
from xml.etree import ElementTree

namespace = "{http://www.w3.org/2000/svg}"
results = {}
for path, source in json.load(sys.stdin).items():
    try:
        root = ElementTree.fromstring(source)
    except ElementTree.ParseError:
        results[path] = None
        continue
    if root.tag != namespace + "svg":
        results[path] = None
        continue
    text = " ".join("".join(element.itertext()) for element in root.iter(namespace + "text"))
    results[path] = " ".join(text.split())
json.dump(results, sys.stdout)
`;

export function inspectSVGs(
	sources: Record<string, string>,
): Promise<Record<string, string | null>> {
	return new Promise<string>((resolve, reject) => {
		const child = execFile(
			"python3",
			["-c", svgInspector],
			{ timeout: 30_000 },
			(error, stdout) => (error ? reject(error) : resolve(stdout)),
		);
		child.stdin?.on("error", reject);
		child.stdin?.end(JSON.stringify(sources));
	}).then((text) => JSON.parse(text));
}

if (import.meta.main) {
	const art = new URL("../content/metro-market/v0.3/art/", import.meta.url);
	await validateArtwork(
		content,
		(path) => readFile(new URL(path, art), "utf8"),
		inspectSVGs,
	);
	console.log(
		`Validated ${content.config.mapName} ${content.config.version} (SHA-256 ${await contentDigest()})`,
	);
}
