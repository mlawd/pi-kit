import {
	AssistantMessageComponent,
	BashExecutionComponent,
	getMarkdownTheme,
	SessionManager,
	type ExtensionAPI,
	type ExtensionContext,
	UserMessageComponent,
} from "@earendil-works/pi-coding-agent";
import type { Component, OverlayHandle, TUI } from "@earendil-works/pi-tui";
import { Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import {
	SUBAGENT_SIDEBAR_WIDTH,
	reservedSubagentSidebarWidth,
} from "./mld-persistent-subagents/sidebar.ts";

interface SubagentOverview {
	id: string;
	profile: string;
	status: string;
	currentTasks: string[];
	startedAt?: string;
	sessionFile?: string;
}

interface SubagentStatusEvent {
	agents?: SubagentOverview[];
}

interface SessionView {
	entries: any[];
	latestTask?: string;
	model?: string;
	tokens?: number;
	contextWindow?: number;
	percent?: number;
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const MAX_ITEM_CHARS = 4_000;

function elapsed(startedAt?: string): string {
	if (!startedAt) return "starting";
	const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000));
	if (seconds < 60) return `${seconds}s`;
	const minutes = Math.floor(seconds / 60);
	const remainder = seconds % 60;
	if (minutes < 60) return `${minutes}m ${remainder.toString().padStart(2, "0")}s`;
	return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function sanitizeTerminalText(text: string): string {
	return text
		.replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, "")
		.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
		.replace(/\x1B[@-_]/g, "")
		.replace(/[\x00-\x08\x0B\x0C\x0E-\x1A\x1C-\x1F\x7F-\x9F]/g, "");
}

function sanitizeValue(value: unknown): unknown {
	if (typeof value === "string") return sanitizeTerminalText(value);
	if (Array.isArray(value)) return value.map(sanitizeValue);
	if (value && typeof value === "object") {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeValue(item)]));
	}
	return value;
}

function contentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) => {
			if (!part || typeof part !== "object") return "";
			const block = part as { type?: string; text?: string; name?: string; arguments?: unknown };
			if (block.type === "text") return block.text ?? "";
			if (block.type === "toolCall") {
				const args = block.arguments ? ` ${JSON.stringify(block.arguments)}` : "";
				return `[tool: ${block.name ?? "unknown"}]${args}`;
			}
			return "";
		})
		.filter(Boolean)
		.join("\n");
}

function readSessionView(sessionFile: string, ctx: ExtensionContext): SessionView {
	const entries = SessionManager.open(sessionFile).getBranch();
	let latestTask: string | undefined;
	let model: string | undefined;
	let tokens: number | undefined;
	let contextWindow: number | undefined;

	for (const entry of entries) {
		if (entry.type !== "message") continue;
		const message = entry.message as any;
		if (message.role === "user") {
			const text = oneLine(contentText(message.content));
			if (text) latestTask = text;
		} else if (message.role === "assistant") {
			if (message.provider && message.model) {
				model = `${message.provider}/${message.model}`;
				contextWindow = ctx.modelRegistry.find(message.provider, message.model)?.contextWindow;
			}
			if (typeof message.usage?.totalTokens === "number") tokens = message.usage.totalTokens;
		}
	}

	return {
		entries,
		latestTask,
		model,
		tokens,
		contextWindow,
		percent: tokens != null && contextWindow ? (tokens / contextWindow) * 100 : undefined,
	};
}

function contextLabel(view?: SessionView): string {
	if (view?.tokens == null) return "ctx —";
	const tokens = `${Math.round(view.tokens / 1000)}k`;
	if (!view.contextWindow || view.percent == null) return `ctx ${tokens}`;
	return `ctx ~${Math.round(view.percent)}% · ${tokens}/${Math.round(view.contextWindow / 1000)}k`;
}

export default function subagentMonitor(pi: ExtensionAPI) {
	let ctx: ExtensionContext | undefined;
	let tui: TUI | undefined;
	let knownAgents: SubagentOverview[] = [];
	let runningAgents: SubagentOverview[] = [];
	let frame = 0;
	let timer: ReturnType<typeof setInterval> | undefined;
	let viewerTimer: ReturnType<typeof setInterval> | undefined;
	let sidebarVisible = false;
	let sidebarClose: (() => void) | undefined;
	let sidebarHandle: OverlayHandle | undefined;
	let sidebarTui: TUI | undefined;
	let sidebarOriginalRender: TUI["render"] | undefined;
	let sidebarWrappedRender: TUI["render"] | undefined;
	let viewer: AgentViewer | undefined;
	let closeViewerOverlay: (() => void) | undefined;
	const sessionViews = new Map<string, SessionView>();

	const refresh = () => {
		tui?.requestRender();
		sidebarTui?.requestRender();
	};

	const borderedLine = (
		content: string,
		width: number,
		border: (text: string) => string,
	): string => {
		if (width < 2) return truncateToWidth(content, width, "");
		const innerWidth = width - 2;
		const fitted = truncateToWidth(content, innerWidth, "");
		const padding = " ".repeat(Math.max(0, innerWidth - visibleWidth(fitted)));
		return border("│") + fitted + padding + border("│");
	};

	class Monitor implements Component {
		render(width: number): string[] {
			if (!ctx || width < 4) return [];
			const theme = ctx.ui.theme;
			const height = Math.max(1, sidebarTui?.terminal.rows ?? 1);
			const innerWidth = width - 2;
			const title = `─ Subagents (${runningAgents.length} running) `;
			const fittedTitle = truncateToWidth(title, innerWidth, "");
			const lines = [
				theme.fg(
					"borderAccent",
					`╭${fittedTitle}${"─".repeat(Math.max(0, innerWidth - visibleWidth(fittedTitle)))}╮`,
				),
			];

			if (runningAgents.length === 0) {
				lines.push(borderedLine(` ${theme.fg("dim", "No subagents running")}`, width, (text) => theme.fg("border", text)));
			} else {
				for (const agent of runningAgents) {
					const status = agent.status === "starting" ? "starting" : elapsed(agent.startedAt);
					const id = sanitizeTerminalText(agent.id);
					const profile = sanitizeTerminalText(agent.profile);
					lines.push(
						borderedLine(
							` ${theme.fg("warning", SPINNER[frame])} ${theme.fg("accent", id)}` +
								` ${theme.fg("dim", `· ${profile} · ${status}`)}`,
							width,
							(text) => theme.fg("border", text),
						),
					);
					const task = sanitizeTerminalText(oneLine(agent.currentTasks.at(-1) ?? "Waiting for task acceptance…"));
					lines.push(borderedLine(`   ${theme.fg("muted", task)}`, width, (text) => theme.fg("border", text)));
				}
			}

			lines.push(borderedLine(` ${theme.fg("dim", "Ctrl+Shift+A · sessions")}`, width, (text) => theme.fg("border", text)));
			while (lines.length < height - 1) lines.push(borderedLine("", width, (text) => theme.fg("border", text)));
			lines.push(theme.fg("borderAccent", `╰${"─".repeat(innerWidth)}╯`));
			return lines.slice(0, height);
		}

		invalidate(): void {}
	}

	class AgentViewer implements Component {
		private mode: "select" | "session" = "select";
		private selected = 0;
		private selectedAgentId?: string;
		private scrollOffset = 0;
		private error?: string;
		private transcriptCache?: { agentId: string; view: SessionView; width: number; lines: string[] };

		constructor(
			private readonly viewerTui: TUI,
			private readonly viewerCtx: ExtensionContext,
			private readonly close: () => void,
		) {}

		private currentAgents(): SubagentOverview[] {
			return knownAgents;
		}

		private selectAgent(): void {
			const agent = this.currentAgents()[this.selected];
			if (!agent?.sessionFile) {
				this.error = "This agent does not have a session file yet.";
				return;
			}
			this.selectedAgentId = agent.id;
			this.mode = "session";
			this.scrollOffset = 0;
			this.error = undefined;
			this.transcriptCache = undefined;
			refreshSessionViews(true);
		}

		handleInput(data: string): void {
			if (matchesKey(data, Key.ctrl("c")) || matchesKey(data, Key.ctrlShift("a"))) {
				this.close();
				return;
			}
			if (matchesKey(data, Key.escape)) {
				if (this.mode === "session") {
					this.mode = "select";
					this.selectedAgentId = undefined;
					this.scrollOffset = 0;
					this.transcriptCache = undefined;
					this.error = undefined;
					this.viewerTui.requestRender();
				} else {
					this.close();
				}
				return;
			}

			if (this.mode === "select") {
				if (matchesKey(data, Key.up)) this.selected = Math.max(0, this.selected - 1);
				else if (matchesKey(data, Key.down)) {
					this.selected = Math.min(Math.max(0, this.currentAgents().length - 1), this.selected + 1);
				} else if (matchesKey(data, Key.enter)) {
					this.selectAgent();
				}
			} else if (matchesKey(data, Key.up)) {
				this.scrollOffset += 1;
			} else if (matchesKey(data, Key.down)) {
				this.scrollOffset = Math.max(0, this.scrollOffset - 1);
			}
			this.viewerTui.requestRender();
		}

		private renderSelect(width: number, maxBodyRows: number): string[] {
			const theme = this.viewerCtx.ui.theme;
			const agents = this.currentAgents();
			this.selected = Math.min(this.selected, Math.max(0, agents.length - 1));
			const lines: string[] = [];

			if (agents.length === 0) {
				lines.push(` ${theme.fg("muted", "No subagents are remembered by this session.")}`);
			} else {
				const reservedRows = this.error ? 4 : 3;
				const maxVisible = Math.max(1, Math.floor((maxBodyRows - reservedRows) / 3));
				const maxStart = Math.max(0, agents.length - maxVisible);
				const start = Math.min(maxStart, Math.max(0, this.selected - Math.floor(maxVisible / 2)));
				const visibleAgents = agents.slice(start, start + maxVisible);
				if (start > 0) lines.push(` ${theme.fg("dim", `↑ ${start} more`)}`);
				for (const [offset, agent] of visibleAgents.entries()) {
					const index = start + offset;
					const view = sessionViews.get(agent.id);
					const active = index === this.selected;
					const prefix = active ? theme.fg("accent", "›") : " ";
					const statusColor = agent.status === "failed" ? "error" : agent.status === "running" ? "warning" : "muted";
					const id = sanitizeTerminalText(agent.id);
					const profile = sanitizeTerminalText(agent.profile);
					const status = sanitizeTerminalText(agent.status);
					const title = `${prefix} ${id} · ${profile} · ${theme.fg(statusColor, status)}`;
					lines.push(` ${active ? theme.bold(theme.fg("accent", title)) : title}`);
					const model = sanitizeTerminalText(view?.model ?? "model —");
					lines.push(`   ${theme.fg("dim", `${model} · ${contextLabel(view)}`)}`);
					const task = sanitizeTerminalText(oneLine(agent.currentTasks.at(-1) ?? view?.latestTask ?? "No recorded task"));
					lines.push(`   ${theme.fg("muted", truncateToWidth(task, Math.max(1, width - 6), "…"))}`);
				}
				const remaining = agents.length - (start + visibleAgents.length);
				if (remaining > 0) lines.push(` ${theme.fg("dim", `↓ ${remaining} more`)}`);
			}
			if (this.error) lines.push(` ${theme.fg("error", this.error)}`);
			lines.push(` ${theme.fg("dim", "↑↓ select · enter open · esc close")}`);
			return lines;
		}

		private renderEntry(entry: any, width: number): string[] {
			const theme = this.viewerCtx.ui.theme;
			if (entry.type !== "message") return [];
			const message = entry.message as any;

			if (message.role === "user") {
				return new UserMessageComponent(sanitizeTerminalText(contentText(message.content)), getMarkdownTheme(), 0).render(width);
			}
			if (message.role === "assistant") {
				const safeMessage = sanitizeValue(message) as typeof message;
				return new AssistantMessageComponent(safeMessage, false, getMarkdownTheme(), undefined, 0).render(width);
			}
			if (message.role === "bashExecution") {
				const bash = new BashExecutionComponent(sanitizeTerminalText(message.command ?? ""), this.viewerTui, message.excludeFromContext);
				bash.appendOutput(sanitizeTerminalText(message.output ?? ""));
				bash.setComplete(message.exitCode, message.cancelled);
				bash.setExpanded(false);
				return bash.render(width);
			}
			if (message.role === "toolResult") {
				const output = sanitizeTerminalText(contentText(message.content));
				const clipped = output.length > MAX_ITEM_CHARS ? `${output.slice(0, MAX_ITEM_CHARS)}\n[…truncated]` : output;
				return [
					theme.fg("toolTitle", theme.bold(sanitizeTerminalText(message.toolName ?? "tool"))),
					...wrapTextWithAnsi(theme.fg("toolOutput", clipped), width),
				];
			}
			return [];
		}

		private renderSession(width: number, maxBodyRows: number): string[] {
			const theme = this.viewerCtx.ui.theme;
			const agent = knownAgents.find((candidate) => candidate.id === this.selectedAgentId);
			if (!agent) return [` ${theme.fg("error", "Selected agent is no longer available")}`];
			const view = sessionViews.get(agent.id);
			if (!view) return [` ${theme.fg("muted", "Loading session…")}`];

			const contentWidth = Math.max(1, width - 4);
			if (
				!this.transcriptCache ||
				this.transcriptCache.agentId !== agent.id ||
				this.transcriptCache.view !== view ||
				this.transcriptCache.width !== contentWidth
			) {
				const lines: string[] = [];
				for (const entry of view.entries.slice(-160)) {
					const rendered = this.renderEntry(entry, contentWidth);
					if (rendered.length > 0) lines.push(...rendered, "");
				}
				if (lines.length === 0) lines.push(theme.fg("muted", "No messages yet."));
				this.transcriptCache = { agentId: agent.id, view, width: contentWidth, lines };
			}
			const transcript = this.transcriptCache.lines;

			const transcriptRows = Math.max(1, maxBodyRows - 4);
			const maxOffset = Math.max(0, transcript.length - transcriptRows);
			this.scrollOffset = Math.min(this.scrollOffset, maxOffset);
			const start = Math.max(0, transcript.length - transcriptRows - this.scrollOffset);
			const id = sanitizeTerminalText(agent.id);
			const profile = sanitizeTerminalText(agent.profile);
			const status = sanitizeTerminalText(agent.status);
			const model = sanitizeTerminalText(view.model ?? "model —");
			return [
				` ${theme.fg("accent", theme.bold(`${id} · ${profile}`))}`,
				` ${theme.fg("dim", `${status} · ${model} · ${contextLabel(view)}`)}`,
				"",
				...transcript.slice(start, start + transcriptRows).map((line) => ` ${line}`),
				` ${theme.fg("dim", "↑↓ scroll · esc agents · ctrl+c close")}`,
			];
		}

		render(width: number): string[] {
			if (width < 4) return [];
			const theme = this.viewerCtx.ui.theme;
			const innerWidth = width - 2;
			const maxOverlayRows = Math.max(2, Math.floor(this.viewerTui.terminal.rows * 0.8));
			const maxBodyRows = Math.max(0, maxOverlayRows - 2);
			const title = this.mode === "select" ? "─ Agent sessions " : "─ Read-only subagent session ";
			const fittedTitle = truncateToWidth(title, innerWidth, "");
			const body =
				this.mode === "select"
					? this.renderSelect(innerWidth, maxBodyRows)
					: this.renderSession(innerWidth, maxBodyRows);
			const fittedBody =
				body.length <= maxBodyRows
					? body
					: maxBodyRows === 0
						? []
						: [...body.slice(0, maxBodyRows - 1), body.at(-1)!];
			return [
				theme.fg(
					"borderAccent",
					`╭${fittedTitle}${"─".repeat(Math.max(0, innerWidth - visibleWidth(fittedTitle)))}╮`,
				),
				...fittedBody.map((line) =>
					borderedLine(line, width, (text) => theme.fg("border", text)),
				),
				theme.fg("borderAccent", `╰${"─".repeat(innerWidth)}╯`),
			];
		}

		invalidate(): void {
			this.transcriptCache = undefined;
		}
	}

	const refreshSessionViews = (force = false) => {
		if (!ctx || !viewer) return;
		for (const agent of knownAgents) {
			if (!agent.sessionFile) continue;
			if (!force && agent.status !== "running" && sessionViews.has(agent.id)) continue;
			try {
				sessionViews.set(agent.id, readSessionView(agent.sessionFile, ctx));
			} catch {
				// A child may be between atomic session writes; keep the previous snapshot.
			}
		}
		viewer?.invalidate();
		refresh();
	};

	const closeViewer = () => {
		closeViewerOverlay?.();
	};

	const openViewer = (viewerCtx: ExtensionContext) => {
		if (viewerCtx.mode !== "tui") return;
		if (viewer) {
			closeViewer();
			return;
		}

		let openedViewer: AgentViewer | undefined;
		void viewerCtx.ui
			.custom<void>(
				(viewerTui, _theme, _keybindings, done) => {
					tui = viewerTui;
					closeViewerOverlay = () => done(undefined);
					openedViewer = new AgentViewer(viewerTui, viewerCtx, closeViewer);
					viewer = openedViewer;
					refreshSessionViews(true);
					viewerTimer = setInterval(() => refreshSessionViews(false), 1_000);
					return openedViewer;
				},
				{
					overlay: true,
					overlayOptions: {
						anchor: "center",
						width: "80%",
						minWidth: 60,
						maxHeight: "80%",
						margin: { left: 2, right: 2 },
					},
				},
			)
			.finally(() => {
				if (viewer !== openedViewer) return;
				if (viewerTimer) clearInterval(viewerTimer);
				viewerTimer = undefined;
				viewer = undefined;
				closeViewerOverlay = undefined;
				refresh();
			});
	};

	pi.registerShortcut("ctrl+shift+a", {
		description: "Open remembered subagent sessions",
		handler: openViewer,
	});

	pi.registerCommand("subagents", {
		description: "Open the remembered subagent session viewer",
		handler: (_args, commandCtx) => openViewer(commandCtx),
	});

	const syncTimer = () => {
		if (runningAgents.length > 0 && !timer) {
			timer = setInterval(() => {
				frame = (frame + 1) % SPINNER.length;
				refresh();
			}, 80);
		} else if (runningAgents.length === 0 && timer) {
			clearInterval(timer);
			timer = undefined;
			frame = 0;
		}
	};

	const restoreSidebar = () => {
		if (sidebarTui && sidebarOriginalRender && sidebarTui.render === sidebarWrappedRender) {
			sidebarTui.render = sidebarOriginalRender;
			sidebarTui.requestRender();
		}
		sidebarVisible = false;
		sidebarClose = undefined;
		sidebarHandle = undefined;
		sidebarTui = undefined;
		sidebarOriginalRender = undefined;
		sidebarWrappedRender = undefined;
	};

	const showSidebar = (sidebarCtx: ExtensionContext) => {
		if (sidebarVisible || sidebarCtx.mode !== "tui") return;
		sidebarVisible = true;
		void sidebarCtx.ui.custom<void>(
			(panelTui, _theme, _keybindings, done) => {
				sidebarTui = panelTui;
				sidebarOriginalRender = panelTui.render;
				const previousRender = panelTui.render;
				sidebarWrappedRender = function (this: TUI, width: number): string[] {
					return previousRender.call(panelTui, width - reservedSubagentSidebarWidth(width));
				};
				panelTui.render = sidebarWrappedRender;
				sidebarClose = () => done(undefined);
				return new Monitor();
			},
			{
				overlay: true,
				overlayOptions: {
					anchor: "top-right",
					width: SUBAGENT_SIDEBAR_WIDTH,
					maxHeight: "100%",
					margin: 0,
					nonCapturing: true,
					visible: (terminalWidth) => reservedSubagentSidebarWidth(terminalWidth) > 0,
				},
				onHandle: (handle) => {
					sidebarHandle = handle;
				},
			},
		).finally(restoreSidebar);
	};

	const closeSidebar = () => {
		const close = sidebarClose;
		const handle = sidebarHandle;
		restoreSidebar();
		close?.();
		if (!close) handle?.hide();
	};

	const syncMonitor = () => {
		syncTimer();
		refresh();
	};

	pi.events.on("mld-persistent-subagents:status", (data) => {
		const event = data as SubagentStatusEvent;
		knownAgents = [...(event.agents ?? [])].sort((a, b) => a.id.localeCompare(b.id));
		runningAgents = knownAgents.filter((agent) => agent.status === "starting" || agent.status === "running");
		syncMonitor();
		refreshSessionViews(true);
	});

	pi.on("session_start", (_event, sessionCtx) => {
		ctx = sessionCtx;
		showSidebar(sessionCtx);
		syncMonitor();
	});

	pi.on("session_shutdown", () => {
		if (timer) clearInterval(timer);
		if (viewerTimer) clearInterval(viewerTimer);
		closeViewer();
		closeSidebar();
		timer = undefined;
		viewerTimer = undefined;
		ctx = undefined;
		tui = undefined;
		knownAgents = [];
		runningAgents = [];
		sessionViews.clear();
		viewer = undefined;
		closeViewerOverlay = undefined;
	});
}
