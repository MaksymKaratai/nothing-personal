#!/usr/bin/env node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
	closeSync,
	realpathSync,
	lstatSync,
	readlinkSync,
	mkdtempSync,
	openSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, isAbsolute, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { pathToFileURL } from "node:url";

const repo = "MaksymKaratai/nothing-personal";
const steps = [
	"verify:deps",
	"verify:design",
	"lint",
	"typecheck",
	"test",
	"test:integration",
	"build",
	"test:e2e",
];
function read(cmd, ...args) {
	const r = spawnSync(cmd, args, {
		encoding: "utf8",
		timeout: 45000,
		maxBuffer: 8 * 1024 * 1024,
	});
	if (r.error || r.status !== 0)
		throw new Error(
			r.error?.message || r.stderr.trim().slice(-350) || `${cmd} failed`,
		);
	return args.includes("-z") ? r.stdout : r.stdout.trim();
}

export function excerpt(raw, success) {
	const lines = stripVTControlCharacters(raw)
		.split(/\r?\n/)
		.map((s) => s.trim())
		.filter(Boolean);
	if (success)
		return lines
			.filter((s) =>
				/verified registry signatures|^Tests\s+\d+ passed|^\d+ passed \(|^.*built in \d+|^ℹ pass |movement reference cases passed/.test(
					s,
				),
			)
			.map((s) => s.slice(0, 110))
			.slice(-3)
			.join(", ");
	const idx = lines.findIndex((s) =>
		/error[: (]|error TS|ERR_|FAIL\s|✘|AssertionError|❌|[0-9]+ failed/i.test(
			s,
		),
	);
	const start = idx < 0 ? Math.max(0, lines.length - 10) : Math.max(0, idx - 1);
	return lines
		.slice(start, start + 12)
		.map((s) => s.slice(0, 200))
		.join("\n")
		.slice(0, 1500);
}
function checkout() {
	const hash = createHash("sha256");
	const head = read("git", "rev-parse", "HEAD");
	hash.update(head).update(read("git", "ls-files", "--stage", "-z"));
	const paths = read(
		"git",
		"ls-files",
		"--cached",
		"--others",
		"--exclude-standard",
		"-z",
	).split("\0");
	for (const path of paths) {
		if (!path) continue;
		const info = lstatSync(path, { throwIfNoEntry: false });
		hash.update(JSON.stringify([path, info?.mode]));
		if (!info) continue;
		if (!info.isFile() && !info.isSymbolicLink())
			throw new Error(`Unsupported checkout entry: ${path}`);
		hash.update(
			createHash("sha256")
				.update(info.isSymbolicLink() ? readlinkSync(path) : readFileSync(path))
				.digest(),
		);
	}
	return { head, digest: hash.digest("hex") };
}
function runPnpm(step, fd) {
	const stdio = ["ignore", fd, fd];
	// Only the fixed commands in steps can reach cmd.exe.
	return process.platform === "win32"
		? spawnSync("cmd.exe", ["/d", "/c", "pnpm", "run", step], { stdio })
		: spawnSync("pnpm", ["run", step], { stdio });
}
export function gate(run = runPnpm) {
	if (JSON.parse(readFileSync("package.json")).name !== "nothing-personal")
		throw new Error("Run inside the game worktree");
	const root = realpathSync(read("git", "rev-parse", "--show-toplevel"));
	const temp = realpathSync(tmpdir());
	const rel = relative(root, temp);
	if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
		throw new Error("Choose a temporary directory outside the worktree");
	const folder = mkdtempSync(join(temp, "np-verification-"));
	console.log("Local logs", folder);
	const results = { ...checkout(), verified: false, steps: [] };
	for (const step of [...steps, "diff", "staged"]) {
		const log = join(folder, `${step.replaceAll(":", "-")}.log`);
		const fd = openSync(log, "wx", 0o600);
		const begin = Date.now();
		let r;
		try {
			r = steps.includes(step)
				? run(step, fd)
				: spawnSync(
						"git",
						["diff", "--check", ...(step === "staged" ? ["--cached"] : [])],
						{ stdio: ["ignore", fd, fd] },
					);
		} finally {
			closeSync(fd);
		}
		const stable = checkout().digest === results.digest;
		const ok = r.status === 0 && !r.error && stable;
		if (!stable) results.invalidatedAt = step;
		results.verified = ok && step === "staged";
		const line = excerpt(readFileSync(log, "utf8"), ok);
		results.steps.push({ step, ok, elapsedMs: Date.now() - begin });
		writeFileSync(
			join(folder, "results.json"),
			JSON.stringify(results, null, 2),
			{ mode: 0o600 },
		);
		console.log(
			ok ? "PASS" : "FAIL",
			step,
			stable
				? r.error?.message || line
				: "Checkout changed during verification",
		);
		if (!ok) {
			process.exitCode = r.status || 1;
			return;
		}
	}
}

export function summarize(pr, required = ["verify", "webkit"]) {
	const checks = (pr.statusCheckRollup ?? []).map((c) => ({
		name: c.name ?? c.context,
		state: c.conclusion || c.state || c.status || "UNKNOWN",
		url: c.detailsUrl || c.targetUrl,
	}));
	const missing = required.filter((n) => !checks.some((c) => c.name === n));
	const bad = checks.filter((c) =>
		[
			"FAILURE",
			"ERROR",
			"CANCELLED",
			"TIMED_OUT",
			"ACTION_REQUIRED",
			"STARTUP_FAILURE",
			"STALE",
		].includes(c.state),
	);
	const green = !missing.length && checks.every((c) => c.state === "SUCCESS");
	const ci = bad.length ? "failed" : green ? "passed" : "pending or incomplete";
	return {
		ci,
		missing,
		checks,
		terminal:
			pr.state !== "OPEN" ||
			!!bad.length ||
			(!missing.length &&
				checks.every((c) =>
					["SKIPPED", "NEUTRAL", "SUCCESS"].includes(c.state),
				)),
	};
}
export async function track(n, watch, query = read) {
	if (!/^[1-9]\d*$/.test(n ?? "")) throw new Error("Expected a numeric PR ID");
	const end = Date.now() + 20 * 60000;
	let pinned;
	let previous = "";
	for (;;) {
		const pr = JSON.parse(
			query(
				"gh",
				"pr",
				"view",
				n,
				"--repo",
				repo,
				"--json",
				"state,headRefOid,baseRefName,reviewDecision,mergeStateStatus,statusCheckRollup,isDraft",
			),
		);
		pinned ??= pr.headRefOid;
		if (pinned !== pr.headRefOid)
			throw new Error("PR changed during observation. Recheck the new head.");
		const result = summarize(pr);
		const msg = [
			pr.state,
			`#${n}`,
			pinned.slice(0, 9),
			"→",
			pr.baseRefName,
			pr.isDraft ? "draft" : "",
			pr.mergeStateStatus,
			pr.reviewDecision,
			result.ci,
			...result.checks.map((c) => `${c.name}=${c.state}`),
			...result.missing.map((c) => `${c}=missing`),
		]
			.filter(Boolean)
			.join(" ");
		if (msg !== previous) console.log(msg);
		previous = msg;
		if (!watch || result.terminal || Date.now() >= end) {
			for (const c of result.checks.filter((c) => c.state !== "SUCCESS"))
				if (c.url) console.log(c.url);
			if (pr.state === "MERGED") return;
			if (pr.state !== "OPEN" || result.ci === "failed") process.exitCode = 1;
			else if (result.ci !== "passed") process.exitCode = 2;
			else if (
				pr.mergeStateStatus !== "CLEAN" ||
				pr.isDraft ||
				pr.baseRefName !== "main" ||
				["REVIEW_REQUIRED", "CHANGES_REQUESTED"].includes(pr.reviewDecision)
			)
				process.exitCode = 3;
			return;
		}
		await wait(45000);
	}
}
function listPrs() {
	const prs = JSON.parse(
		read(
			"gh",
			"pr",
			"list",
			"--repo",
			repo,
			"--state",
			"all",
			"--limit",
			"12",
			"--json",
			"number,state,headRefName,headRefOid,baseRefName,mergeCommit,mergeStateStatus,reviewDecision,statusCheckRollup,isDraft",
		),
	);
	for (const pr of prs) {
		console.log(
			[
				`#${pr.number}`,
				pr.state,
				pr.headRefName,
				pr.headRefOid.slice(0, 9),
				"→",
				pr.baseRefName,
				pr.mergeCommit?.oid?.slice(0, 9),
				summarize(pr).ci,
				...(pr.state === "OPEN"
					? [pr.isDraft ? "draft" : "", pr.mergeStateStatus, pr.reviewDecision]
					: []),
			]
				.filter(Boolean)
				.join(" "),
		);
	}
}
export function brief(source, coordinator) {
	const marker = "\n## Nothing Personal · release 0.3\n";
	const at = coordinator.indexOf(marker);
	if (at < 0) return source;
	const shared = coordinator.slice(at);
	const offset = source.indexOf(shared);
	if (offset < 0) return source;
	return (
		source.slice(0, offset) +
		"\n[Identical shared rules in 00-Start-Here.md]\n" +
		source.slice(offset + shared.length)
	);
}
function requirements(n) {
	if (!/^(0[1-9]|1[01])$/.test(n ?? ""))
		throw new Error("Expected 01 through 11");
	const root = "docs/implementation/";
	const coordinator = readFileSync(`${root}00-Start-Here.md`, "utf8");
	const source = readFileSync(
		read("git", "ls-files", `${root + n}-*.md`),
		"utf8",
	);
	console.log(
		"Read 00-Start-Here.md once. The following omits only an exact copy of the shared rules if present.",
	);
	console.log(brief(source, coordinator));
}
if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	const [action, arg, option] = process.argv.slice(2);
	try {
		if (action === "gate") gate();
		else if (action === "prs") listPrs();
		else if (action === "pr") await track(arg, option === "--wait");
		else if (action === "brief") requirements(arg);
		else
			throw new Error(
				"Usage: node np.mjs gate | prs | pr NUMBER [--wait] | brief UNIT",
			);
	} catch (e) {
		console.error(e.message);
		process.exitCode = 1;
	}
}
