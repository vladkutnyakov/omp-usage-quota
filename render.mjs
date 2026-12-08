// Pure rendering for the quota strip: reports -> groups -> one ASCII/SGR row.

const BAR = 5;
const FILLED_BG = "48;2;36;92;166"; // #245ca6
const TRACK_BG = "48;2;66;71;81"; // #424751
const WHITE_FG = "38;2;255;255;255";
const SGR = /\x1b\[[0-9;]*m/g;

const PROVIDER_LABELS = {
	"alibaba-token-plan": "AL",
	anthropic: "CL",
	"charm-hyper": "CH",
	"cline-pass": "CP",
	commandcode: "CC",
	cursor: "CU",
	devin: "DV",
	"factory-droid": "FD",
	"github-copilot": "GH",
	"kimi-code": "KM",
	"kimi-code-global": "KG",
	kiro: "KI",
	"minimax-code": "MM",
	"muse-code": "MU",
	ollama: "OL",
	"ollama-cloud": "OC",
	"openai-codex": "CX",
	"opencode-go": "GO",
	"opencode-zen": "ZN",
	synthetic: "SY",
	umans: "UM",
	venice: "VE",
	"xai-oauth": "XA",
	zai: "ZA",
};

const plain = text => text.replace(SGR, "");
const clamp01 = value => Math.min(1, Math.max(0, value));
const ascii = text => String(text).replace(/[^\x20-\x7e]/g, "?");
const trimLabel = text => (text.length > 8 ? `${text.slice(0, 7)}~` : text);

function usedFraction(limit) {
	const amount = limit.amount ?? {};
	let fraction;
	if (Number.isFinite(amount.usedFraction)) fraction = amount.usedFraction;
	else if (Number.isFinite(amount.used) && Number.isFinite(amount.limit) && amount.limit > 0) {
		fraction = amount.used / amount.limit;
	} else if (amount.unit === "percent" && Number.isFinite(amount.used)) fraction = amount.used / 100;
	else if (Number.isFinite(amount.remainingFraction)) fraction = Math.max(0, 1 - amount.remainingFraction);
	return Number.isFinite(fraction) ? fraction : undefined;
}

function providerLabel(provider) {
	const known = PROVIDER_LABELS[provider];
	if (known) return known;
	const id = ascii(provider ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
	return id.slice(0, 6) || "?";
}

/** Normalize usage reports into display groups; providers named in `unavailable` get an `n/a` row instead of vanishing. */
export function reportGroups(reports, unavailable = []) {
	const groups = [];
	for (const report of reports ?? []) {
		const seen = new Set();
		const windows = [];
		const labels = [];
		for (const limit of report.limits ?? []) {
			const window = limit.window;
			if (!window || window.id === "retry-after") continue;
			const shared = limit.scope?.sharedGroup;
			if (shared !== undefined) {
				if (seen.has(shared)) continue;
				seen.add(shared);
			}
			const base = window.id === "monthly" ? "mo" : ascii(window.id);
			labels.push(base);
			const disambiguator = labels.filter(label => label === base).length > 1 ? windowDetail(limit) : "";
			windows.push({
				label: trimLabel(disambiguator ? `${base}/${disambiguator}` : base),
				used: usedFraction(limit),
				resetsAt: window.resetsAt,
			});
		}
		if (windows.length > 0) groups.push({ provider: report.provider, windows });
	}
	const present = new Set(groups.map(group => group.provider));
	for (const provider of unavailable) {
		if (present.has(provider)) continue;
		present.add(provider);
		groups.push({ provider, windows: [{ label: "n/a", used: undefined }] });
	}
	const totals = new Map();
	for (const group of groups) totals.set(group.provider, (totals.get(group.provider) ?? 0) + 1);
	const seen = new Map();
	for (const group of groups) {
		if (totals.get(group.provider) < 2) continue;
		const account = (seen.get(group.provider) ?? 0) + 1;
		seen.set(group.provider, account);
		group.account = account;
	}
	return groups;
}

function windowDetail(limit) {
	const scope = limit.scope ?? {};
	for (const value of [scope.tier, scope.modelId, limit.label]) {
		if (typeof value === "string" && value.trim()) return trimLabel(ascii(value.trim()));
	}
	return "";
}

/** Five-cell track, percent centered inside, left part filled up to the used fraction. */
function bar(used) {
	let text = used === undefined ? "-" : `${Math.round(Math.max(0, used) * 100)}%`;
	if (text.length > BAR) text = ">999%";
	const pad = BAR - text.length;
	const left = Math.floor(pad / 2);
	const body = " ".repeat(left) + text + " ".repeat(pad - left);
	const filled = used === undefined ? 0 : Math.round(clamp01(used) * BAR);
	let out = "";
	for (let i = 0; i < BAR; i++) out += `\x1b[${WHITE_FG}m\x1b[${i < filled ? FILLED_BG : TRACK_BG}m${body[i]}\x1b[0m`;
	return out;
}

/** Compact time until a window resets: `4h12m`, `2d3h`, `<1m`, `-` when unknown. */
export function formatReset(resetsAt, now = Date.now()) {
	if (!Number.isFinite(resetsAt)) return "-";
	const ms = resetsAt - now;
	if (ms < 60_000) return "<1m";
	const minutes = Math.floor(ms / 60_000);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return minutes % 60 ? `${hours}h${minutes % 60}m` : `${hours}h`;
	const days = Math.floor(hours / 24);
	return hours % 24 ? `${days}d${hours % 24}h` : `${days}d`;
}

function groupLabel(group) {
	return `\x1b[1m${providerLabel(group.provider)}\x1b[22m${group.account ? `#${group.account}` : ""}`;
}

/** Windows ordered round-robin: first window of every group, then the second, and so on. */
function roundRobin(groups) {
	const flat = [];
	for (let round = 0; ; round++) {
		let added = false;
		groups.forEach((group, index) => {
			if (group.windows[round] !== undefined) {
				flat.push([index, round]);
				added = true;
			}
		});
		if (!added) return flat;
	}
}

function buildRow(groups, flat, keep, stale, detail, now) {
	const byGroup = new Map();
	for (const [groupIndex, windowIndex] of flat.slice(0, keep)) {
		const windowIndexes = byGroup.get(groupIndex) ?? [];
		windowIndexes.push(windowIndex);
		byGroup.set(groupIndex, windowIndexes);
	}
	const parts = [];
	for (const [groupIndex, windows] of [...byGroup].sort((a, b) => a[0] - b[0])) {
		const group = groups[groupIndex];
		const cells = windows.map(index => {
			const window = group.windows[index];
			const reset = detail ? ` ${formatReset(window.resetsAt, now)}` : "";
			return window.label + bar(window.used) + reset;
		});
		parts.push(`${groupLabel(group)} ${cells.join(" ")}`);
	}
	const hidden = flat.length - keep;
	const suffix = hidden > 0 ? (parts.length > 0 ? ` +${hidden}` : `+${hidden}`) : "";
	return `${stale ? "~ " : ""}${parts.join(" | ")}${suffix}`;
}

/**
 * One widget row no wider than `width`; `[]` when nothing fits.
 * `status` carries a placeholder (`loading`, `no data`, `unavailable`) or `stale` for an outdated snapshot.
 * `detail` appends each window's reset time; `now` fixes the countdown for tests.
 */
export function renderQuotaRows(groups, width, status, detail = false, now = Date.now()) {
	const limit = Math.floor(width);
	if (!(limit > 0)) return [];
	if (!groups || groups.length === 0) return status ? [`Usage: ${status}`.slice(0, limit)] : [];
	const stale = status === "stale";
	const flat = roundRobin(groups);
	for (let keep = flat.length; keep >= 0; keep--) {
		const row = buildRow(groups, flat, keep, stale, detail, now);
		if (plain(row).length <= limit) return [row];
	}
	return [];
}

/** Detail panel: one line per window with its reset, a mode hint, and a status line when empty. */
export function renderQuotaPanel(groups, width, status, detail = false, now = Date.now()) {
	const limit = Math.floor(width);
	if (!(limit > 0)) return [];
	const lines = [];
	if (!groups || groups.length === 0) {
		lines.push(`Usage: ${status ?? "no data"}`);
	} else {
		lines.push("Quota");
		for (const group of groups) {
			lines.push(groupLabel(group));
			for (const window of group.windows) {
				lines.push(`  ${window.label} ${bar(window.used)} ${formatReset(window.resetsAt, now)}`);
			}
		}
	}
	lines.push(`d  strip details: ${detail ? "on" : "off"}   Esc/q  close`);
	return lines.map(line => (plain(line).length <= limit ? line : plain(line).slice(0, limit)));
}
