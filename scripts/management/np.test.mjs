import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize, excerpt, brief } from "./np.mjs";
const status = (...checks) =>
	summarize({
		state: "OPEN",
		statusCheckRollup: checks.map(([name, conclusion]) => ({
			name,
			conclusion,
		})),
	});
test("missing check never passes", () => {
	assert.equal(status().terminal, false);
	assert.notEqual(status(["webkit", "SUCCESS"]).ci, "passed");
});
test("all checks must pass", () => {
	assert.equal(
		status(["verify", "SUCCESS"], ["webkit", "SUCCESS"]).ci,
		"passed",
	);
	for (const c of [
		"SKIPPED",
		"QUEUED",
		"NEUTRAL",
		"IN_PROGRESS",
		"FAILURE",
		"CANCELLED",
	])
		assert.notEqual(status(["verify", "SUCCESS"], ["webkit", c]).ci, "passed");
});
test("failing checks stop observation", () =>
	assert.equal(status(["verify", "FAILURE"]).ci, "failed"));
test("failure excerpt is bounded and retains error", () => {
	const s = excerpt(
		`${"ok\n".repeat(500)}error TS1234: bad\n${"x".repeat(50000)}`,
		false,
	);
	assert.match(s, /TS1234/);
	assert.ok(s.length <= 1500);
});
test("success keeps test counts", () =>
	assert.match(excerpt("Tests 791 passed (791)", true), /791/));
const shared = "\n## Nothing Personal · release 0.3\nA\nB\nC\n";
test("brief keeps all text on any difference", () => {
	for (const part of ["A\nB\nC", shared.replace("B", "D")]) {
		assert.equal(brief(part, shared), part);
	}
});
test("brief keeps surrounding requirements", () => {
	const out = brief(`before${shared}after`, `intro${shared}`);
	assert.match(out, /^before\n\[Identical shared rules.*\]\nafter$/);
});
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

function fixture(t, script, inside = false) {
	const temp = mkdtempSync(join(tmpdir(), "np-helper-test-"));
	t.after(() => rmSync(temp, { recursive: true, force: true }));
	const cwd = join(temp, "project");
	const env = { ...process.env };
	for (const key of Object.keys(env))
		if (key.startsWith("GIT_")) delete env[key];
	const git = (...args) => {
		const r = spawnSync("git", args, { cwd: temp, encoding: "utf8", env });
		assert.equal(r.status, 0, r.stderr);
	};
	git("init", "-q", "project");
	writeFileSync(join(cwd, "package.json"), '{"name":"nothing-personal"}');
	git("-C", cwd, "add", "package.json");
	git(
		"-C",
		cwd,
		"-c",
		"user.name=Fixture",
		"-c",
		"user.email=fixture@example.invalid",
		"-c",
		"commit.gpgsign=false",
		"-c",
		"core.hooksPath=unused-hooks",
		"commit",
		"-qm",
		"fixture",
	);
	const dir = inside ? cwd : temp;
	const moduleUrl = JSON.stringify(new URL("./np.mjs", import.meta.url).href);
	return spawnSync(
		process.execPath,
		[
			"--input-type=module",
			"--eval",
			`import {gate,track} from ${moduleUrl}; import {writeFileSync} from "node:fs"; ${script}`,
		],
		{
			cwd,
			encoding: "utf8",
			env: { ...env, TMPDIR: dir, TEMP: dir, TMP: dir },
		},
	);
}
test("reject temporary logs inside the checkout", (t) => {
	const result = fixture(t, "gate(()=>({status:0}))", true);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /outside the worktree/);
});
test("gate keeps full log locally, stops on failed step and preserves exit code", (t) => {
	const result = fixture(
		t,
		'gate((step,fd)=>{if(step==="lint"){writeFileSync(fd,"error: broken details");return {status:7}}return {status:0}})',
	);
	assert.equal(result.status, 7);
	assert.match(result.stdout, /FAIL lint error: broken/);
	assert.doesNotMatch(result.stdout, /typecheck/);
	const dir = result.stdout.split("\n")[0].slice("Local logs ".length);
	assert.match(readFileSync(join(dir, "lint.log"), "utf8"), /details/);
	assert.equal(
		JSON.parse(readFileSync(join(dir, "results.json"))).steps.length,
		3,
	);
});
test("green CI cannot conceal approval requirement", (t) => {
	const pr = {
		state: "OPEN",
		headRefOid: "abc",
		baseRefName: "main",
		reviewDecision: "REVIEW_REQUIRED",
		mergeStateStatus: "CLEAN",
		statusCheckRollup: [
			{ name: "verify", conclusion: "SUCCESS" },
			{ name: "webkit", conclusion: "SUCCESS" },
		],
	};
	const result = fixture(
		t,
		`await track("6",false,()=>JSON.stringify(${JSON.stringify(pr)}))`,
	);
	assert.equal(result.status, 3);
	assert.match(result.stdout, /REVIEW_REQUIRED passed/);
});
test("dirty inputs changing during a gate invalidate the result", (t) => {
	const result = fixture(
		t,
		'gate(()=>{writeFileSync("new-file","changed");return {status:0}})',
	);
	assert.equal(result.status, 1);
	assert.match(result.stdout, /Checkout changed/);
	const dir = result.stdout.split("\n")[0].slice("Local logs ".length);
	assert.equal(
		JSON.parse(readFileSync(join(dir, "results.json"))).verified,
		false,
	);
});
test("an unrelated skip cannot interrupt active required jobs", () => {
	assert.equal(
		status(
			["verify", "QUEUED"],
			["webkit", "IN_PROGRESS"],
			["other", "SKIPPED"],
		).terminal,
		false,
	);
	assert.equal(
		status(["verify", "SUCCESS"], ["webkit", "SKIPPED"]).terminal,
		true,
	);
});
test("a skipped required job waits for the remaining CI diagnostics", () => {
	const result = status(["verify", "IN_PROGRESS"], ["webkit", "SKIPPED"]);
	assert.equal(result.terminal, false);
	assert.equal(result.ci, "pending or incomplete");
});
