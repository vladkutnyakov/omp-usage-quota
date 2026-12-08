import assert from "node:assert/strict";
import test from "node:test";
import { formatReset, renderQuotaPanel, renderQuotaRows, reportGroups } from "./render.mjs";

const SGR = /\x1b\[[0-9;]*m/g;
const plain = row => row.replace(SGR, "");
const limit = (id, percent, extra = {}) => ({
	id: `${id}-limit`,
	label: `${id} limit`,
	window: { id },
	amount: { used: percent, usedFraction: percent / 100, unit: "percent" },
	scope: { provider: "p", ...extra },
});
const reports = [
	{ provider: "openai-codex", limits: [limit("5h", 30), limit("7d", 80)] },
	{ provider: "opencode-go", limits: [limit("5h", 0), limit("7d", 100), limit("monthly", 125)] },
];

test("all windows fit one row with a group separator", () => {
	const [row] = renderQuotaRows(reportGroups(reports), 47);
	assert.equal(plain(row), "CX 5h 30%  7d 80%  | GO 5h 0%   7d100%  mo125% ");
	assert.equal(plain(row).length, 47);
	assert.match(row, /\x1b\[1mCX\x1b\[22m/);
	assert.match(row, /\x1b\[1mGO\x1b\[22m/);
	assert.equal(row.match(/\x1b\[1m/g)?.length, 2);
});

test("narrow widths drop windows with a +N suffix", () => {
	const groups = reportGroups(reports);
	assert.deepEqual(renderQuotaRows(groups, 42).map(plain), ["CX 5h 30%  7d 80%  | GO 5h 0%   7d100%  +1"]);
	assert.deepEqual(renderQuotaRows(groups, 34).map(plain), ["CX 5h 30%  7d 80%  | GO 5h 0%   +2"]);
	assert.deepEqual(renderQuotaRows(groups, 26).map(plain), ["CX 5h 30%  | GO 5h 0%   +3"]);
	assert.deepEqual(renderQuotaRows(groups, 13).map(plain), ["CX 5h 30%  +4"]);
	assert.deepEqual(renderQuotaRows(groups, 12).map(plain), ["+5"]);
	assert.deepEqual(renderQuotaRows(groups, 1), []);
});

test("rows never exceed the width", () => {
	const groups = reportGroups(reports);
	for (const width of [80, 47, 42, 34, 26, 13, 12, 2, 1]) {
		for (const row of renderQuotaRows(groups, width, width === 13 ? "stale" : undefined)) {
			assert.ok(plain(row).length <= width, `${plain(row)} > ${width}`);
		}
	}
});

test("bar fill, centering and unknown values", () => {
	const row = renderQuotaRows(reportGroups([{ provider: "openai-codex", limits: [limit("5h", 30)] }]), 40)[0];
	const bar = row.slice(row.indexOf("5h") + 2);
	const cells = [...bar.matchAll(/\x1b\[38;2;255;255;255m\x1b\[48;2;([0-9;]+)m(.)\x1b\[0m/g)];
	assert.equal(cells.length, 5);
	assert.deepEqual(cells.map(cell => cell[2]), [" ", "3", "0", "%", " "]);
	assert.deepEqual(
		cells.map(cell => cell[1]),
		["36;92;166", "36;92;166", "66;71;81", "66;71;81", "66;71;81"],
	);

	const full = renderQuotaRows(reportGroups([{ provider: "x", limits: [limit("7d", 100)] }]), 40)[0];
	assert.equal(full.match(/48;2;36;92;166/g)?.length, 5);
	const over = renderQuotaRows(reportGroups([{ provider: "x", limits: [limit("7d", 125)] }]), 40)[0];
	assert.match(plain(over), /125%/);
	assert.equal(over.match(/48;2;36;92;166/g)?.length, 5);
	const empty = renderQuotaRows(reportGroups([{ provider: "x", limits: [limit("5h", 0)] }]), 40)[0];
	assert.equal(empty.match(/48;2;36;92;166/g), null);
	const unknown = renderQuotaRows(reportGroups([{ provider: "x", limits: [{ id: "a", label: "a", window: { id: "5h" }, scope: { provider: "x" } }] }]), 40)[0];
	assert.equal(plain(unknown).slice(-5), "  -  ");
});

test("stale prefix, shared-group dedupe and account numbering", () => {
	const stale = renderQuotaRows(reportGroups(reports), 40, "stale")[0];
	assert.ok(plain(stale).startsWith("~ "));
	const shared = reportGroups([
		{
			provider: "anthropic",
			limits: [limit("5h", 10, { sharedGroup: "g" }), limit("5h", 10, { sharedGroup: "g" }), limit("7d", 20)],
		},
	]);
	assert.equal(shared[0].windows.length, 2);
	const two = reportGroups([
		{ provider: "openai-codex", limits: [limit("5h", 1)] },
		{ provider: "openai-codex", limits: [limit("5h", 2)] },
	]);
	assert.deepEqual(two.map(group => group.account), [1, 2]);
	assert.match(plain(renderQuotaRows(two, 40)[0]), /CX#1/);
});

test("placeholder states", () => {
	assert.deepEqual(renderQuotaRows([], 20, "loading"), ["Usage: loading"]);
	assert.deepEqual(renderQuotaRows([], 20, "no data"), ["Usage: no data"]);
	assert.deepEqual(renderQuotaRows([], 6, "unavailable"), ["Usage:"]);
	assert.deepEqual(renderQuotaRows([], 0, "loading"), []);
});

test("formatReset", () => {
	const now = 1_700_000_000_000;
	assert.equal(formatReset(now + 30_000, now), "<1m");
	assert.equal(formatReset(now + 45 * 60_000, now), "45m");
	assert.equal(formatReset(now + (4 * 60 + 12) * 60_000, now), "4h12m");
	assert.equal(formatReset(now + 2 * 60 * 60_000, now), "2h");
	assert.equal(formatReset(now + (3 * 24 + 2) * 60 * 60_000, now), "3d2h");
	assert.equal(formatReset(undefined, now), "-");
});

test("detail mode appends reset times", () => {
	const now = 1_700_000_000_000;
	const lim = (id, percent, resetsAt) => ({
		id,
		label: id,
		window: { id, resetsAt },
		amount: { used: percent, usedFraction: percent / 100, unit: "percent" },
		scope: { provider: "openai-codex" },
	});
	const groups = reportGroups([
		{ provider: "openai-codex", limits: [lim("5h", 30, now + (4 * 60 + 12) * 60_000), lim("7d", 80, now + (3 * 24 + 2) * 60 * 60_000)] },
	]);
	const [row] = renderQuotaRows(groups, 80, undefined, true, now);
	assert.match(plain(row), /4h12m/);
	assert.match(plain(row), /3d2h/);
	assert.ok(plain(row).length <= 80);
	assert.doesNotMatch(plain(renderQuotaRows(groups, 80, undefined, false, now)[0]), /4h12m/);
});

test("panel lists windows with resets and a mode hint", () => {
	const now = 1_700_000_000_000;
	const lim = (id, percent, resetsAt) => ({
		id,
		label: id,
		window: { id, resetsAt },
		amount: { used: percent, usedFraction: percent / 100, unit: "percent" },
		scope: { provider: "openai-codex" },
	});
	const groups = reportGroups([
		{ provider: "openai-codex", limits: [lim("5h", 30, now + (4 * 60 + 12) * 60_000), lim("7d", 80, now + (3 * 24 + 2) * 60 * 60_000)] },
	]);
	const panel = renderQuotaPanel(groups, 80, undefined, false, now);
	assert.equal(panel[0], "Quota");
	assert.ok(panel.some(line => plain(line).includes("4h12m")));
	assert.ok(panel.some(line => plain(line).includes("strip details: off")));
	assert.ok(panel.every(line => plain(line).length <= 80));
	assert.match(plain(renderQuotaPanel(groups, 80, undefined, true, now).join("\n")), /strip details: on/);
	assert.deepEqual(renderQuotaPanel([], 80, "no data"), ["Usage: no data", "d  strip details: off   Esc/q  close"]);
});

test("providers without reports stay visible as n/a", () => {
	const lim = percent => ({
		id: "5h",
		label: "5h limit",
		window: { id: "5h" },
		amount: { used: percent, usedFraction: percent / 100, unit: "percent" },
		scope: { provider: "opencode-go" },
	});
	const groups = reportGroups([{ provider: "opencode-go", limits: [lim(13)] }], ["openai-codex"]);
	assert.deepEqual(groups.map(group => group.provider), ["opencode-go", "openai-codex"]);
	const codex = groups.find(group => group.provider === "openai-codex");
	assert.equal(codex.windows[0].label, "n/a");
	assert.equal(codex.windows[0].used, undefined);
	const row = plain(renderQuotaRows(groups, 60)[0]);
	assert.match(row, /CX n\/a/);
	assert.match(row, / - /);
});

test("built-in provider labels cover every OMP quota provider", () => {
	const lim = {
		id: "5h",
		label: "5h limit",
		window: { id: "5h" },
		amount: { used: 10, usedFraction: 0.1, unit: "percent" },
		scope: {},
	};
	const label = provider => plain(renderQuotaRows(reportGroups([{ provider, limits: [lim] }]), 40)[0]);
	for (const [provider, expected] of [
		["kimi-code-global", "KG"],
		["github-copilot", "GH"],
		["opencode-zen", "ZN"],
		["zai", "ZA"],
		["kiro", "KI"],
	]) {
		assert.match(label(provider), new RegExp(expected));
	}
	assert.match(label("some-custom"), /somecu/);
});
