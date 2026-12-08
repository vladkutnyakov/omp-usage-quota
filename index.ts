import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { renderQuotaPanel, renderQuotaRows, reportGroups } from "./render.mjs";

const KEY = "usage-stats-quota-bars";
const REFRESH_MS = 30_000;

interface QuotaWindow {
	label: string;
	used: number | undefined;
}

export interface QuotaGroup {
	provider: string;
	account?: number;
	windows: QuotaWindow[];
}

type QuotaStatus = "loading" | "no data" | "unavailable" | "stale" | undefined;

/** Only the host surface this extension touches, so the file stays independent of host internals. */
interface QuotaContext {
	mode: string;
	hasUI: boolean;
	agent?: { kind?: string };
	ui: {
		setWidget(key: string, content: unknown, options?: { placement: "belowEditor" }): void;
		custom?(factory: (ui: QuotaUi, theme: unknown, keybindings: unknown, done: (value?: unknown) => void) => QuotaPanel): Promise<unknown>;
	};
	modelRegistry: {
		getProviderBaseUrl(provider: string): string | undefined;
		authStorage: {
			usage: {
				reports(options?: {
					baseUrlResolver?: (provider: string) => string | undefined;
					signal?: AbortSignal;
				}): Promise<unknown[] | null>;
				providerFor?(provider: string): unknown;
			};
			credentials?: { list(): { provider: string }[] };
		};
	};
	setInterval(callback: () => void, ms: number): unknown;
	clearTimer(timer: unknown): void;
}

interface QuotaUi {
	requestRender(): void;
}

interface QuotaPanel {
	render(width: number): string[];
	handleInput(data: string): void;
}

/** A report's provider id, read only after a runtime shape check. */
function providerOf(report: unknown): string | undefined {
	if (report === null || typeof report !== "object" || !("provider" in report)) return undefined;
	const value = report.provider;
	return typeof value === "string" ? value : undefined;
}

/** Stored providers that have a quota endpoint but returned no report (e.g. a 403), so the strip can show `n/a`. */
function missingProviders(ctx: QuotaContext, reports: unknown[]): string[] {
	const storage = ctx.modelRegistry.authStorage;
	const credentials = storage.credentials;
	if (!credentials || typeof credentials.list !== "function") return [];
	const reported = new Set(reports.map(providerOf));
	const stored = new Set(credentials.list().map(row => row.provider));
	const missing = [];
	for (const provider of stored) {
		if (reported.has(provider)) continue;
		try {
			if (storage.usage.providerFor?.(provider) !== undefined) missing.push(provider);
		} catch {
			// A provider whose adapter cannot be resolved is simply not shown.
		}
	}
	return missing;
}

export default function usageBars(pi: ExtensionAPI): void {
	let host: QuotaContext | undefined;
	let timer: unknown;
	let abort: AbortController | undefined;
	let repaint: () => void = () => {};
	let groups: QuotaGroup[] = [];
	let status: QuotaStatus = "loading";
	let running = false;
	let detail = false;

	const stop = () => {
		if (timer !== undefined) host?.clearTimer(timer);
		timer = undefined;
		abort?.abort();
		abort = undefined;
		host?.ui.setWidget(KEY, undefined);
		groups = [];
		status = "loading";
	};

	const run = async (ctx: QuotaContext, signal: AbortSignal) => {
		if (running) return;
		running = true;
		try {
			const reports = await ctx.modelRegistry.authStorage.usage.reports({
				baseUrlResolver: provider => ctx.modelRegistry.getProviderBaseUrl(provider),
				signal,
			});
			if (signal.aborted) return;
			if (reports == null) {
				status = groups.length > 0 ? "stale" : "unavailable";
			} else {
				groups = reportGroups(reports, missingProviders(ctx, reports)) as QuotaGroup[];
				status = groups.length > 0 ? undefined : "no data";
			}
		} catch {
			if (!signal.aborted) status = groups.length > 0 ? "stale" : "unavailable";
		} finally {
			running = false;
			if (!signal.aborted) repaint();
		}
	};

	const start = (ctx: QuotaContext) => {
		stop();
		if (ctx.mode !== "tui" || !ctx.hasUI || ctx.agent?.kind !== "main") return;
		host = ctx;
		ctx.ui.setWidget(
			KEY,
			(ui: QuotaUi) => {
				repaint = () => ui.requestRender();
				return { render: (width: number) => renderQuotaRows(groups, width, status, detail) };
			},
			{ placement: "belowEditor" },
		);
		const controller = new AbortController();
		abort = controller;
		void run(ctx, controller.signal);
		timer = ctx.setInterval(() => void run(ctx, controller.signal), REFRESH_MS);
	};

	// `/quota` opens the detail panel; inside it `d` toggles the strip's reset times. Headless falls back to a direct toggle.
	pi.registerCommand("quota", {
		description: "Open quota details; d toggles strip details",
		handler: async (_args, commandCtx) => {
			const ctx = commandCtx as unknown as QuotaContext;
			if (ctx.mode !== "tui" || !ctx.hasUI || typeof ctx.ui.custom !== "function") {
				detail = !detail;
				repaint();
				return;
			}
			await ctx.ui.custom((ui, _theme, _keybindings, done) => ({
				render: (width: number) => renderQuotaPanel(groups, width, status, detail),
				handleInput: (data: string) => {
					if (data === "d") {
						detail = !detail;
						repaint();
						ui.requestRender();
						return;
					}
					if (data === "\x1b" || data === "\x03" || data === "q" || data === "Q") done(undefined);
				},
			}));
		},
	});

	// The host's ExtensionContext is a superset of QuotaContext; the cast keeps this file off host internals.
	pi.on("session_start", async (_event, ctx) => start(ctx as unknown as QuotaContext));
	pi.on("session_switch", async (_event, ctx) => start(ctx as unknown as QuotaContext));
	pi.on("session_shutdown", async () => stop());
}
