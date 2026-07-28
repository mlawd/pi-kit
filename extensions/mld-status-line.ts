import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionContext,
	type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import type { Component, EditorTheme, TUI } from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

function fitLine(content: string, width: number, border: (text: string) => string): string {
	if (width <= 0) return "";
	if (width === 1) return border("─");
	const available = Math.max(0, width - 2);
	const text = truncateToWidth(content, available, "");
	return border("─") + text + border("─".repeat(Math.max(0, available - visibleWidth(text)))) + border("─");
}

function contextText(ctx: ExtensionContext): string {
	const usage = ctx.getContextUsage();
	const window = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (!usage || !window || usage.percent == null) return "ctx ?";
	return `ctx ${Math.round(usage.percent)}%/${Math.round(window / 1000)}k`;
}

class EmptyFooter implements Component {
	render(): string[] {
		return [];
	}
	invalidate(): void {}
}

interface SubagentStatusEvent {
	agents?: Array<{
		id: string;
		status: string;
	}>;
}

/** OMP-style status line integrated into the editor border above the prompt. */
export default function (pi: ExtensionAPI) {
	let tui: TUI | undefined;
	let branch = "";
	let parentWorking = false;
	let runningSubagents: string[] = [];
	let frame = 0;
	let timer: ReturnType<typeof setInterval> | undefined;
	const spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

	const refresh = () => tui?.requestRender();
	const isAnimating = () => parentWorking || runningSubagents.length > 0;
	const syncAnimation = () => {
		if (isAnimating() && !timer) {
			timer = setInterval(() => {
				frame = (frame + 1) % spinner.length;
				refresh();
			}, 80);
		} else if (!isAnimating() && timer) {
			clearInterval(timer);
			timer = undefined;
			frame = 0;
		}
		refresh();
	};

	pi.events.on("mld-persistent-subagents:status", (data) => {
		const event = data as SubagentStatusEvent;
		runningSubagents = (event.agents ?? [])
			.filter((agent) => agent.status === "starting" || agent.status === "running")
			.map((agent) => agent.id)
			.sort();
		syncAnimation();
	});

	pi.on("agent_start", () => {
		parentWorking = true;
		syncAnimation();
	});

	pi.on("agent_settled", () => {
		parentWorking = false;
		syncAnimation();
	});

	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		ctx.ui.setWorkingVisible(false);
		ctx.ui.setFooter(() => new EmptyFooter());

		const updateBranch = async () => {
			const result = await pi.exec("git", ["branch", "--show-current"], { cwd: ctx.cwd }).catch(() => undefined);
			branch = result?.stdout.trim() ?? "";
			refresh();
		};
		void updateBranch();

		class OmpEditor extends CustomEditor {
			constructor(tuiInstance: TUI, theme: EditorTheme, keybindings: KeybindingsManager) {
				super(tuiInstance, theme, keybindings, { paddingX: 0 });
				tui = tuiInstance;
			}

			render(width: number): string[] {
				const lines = super.render(width);
				if (lines.length === 0) return lines;
				const theme = ctx.ui.theme;
				const model = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "no model";
				const thinking = pi.getThinkingLevel();
				const separator = theme.fg("dim", " › ");
				const status = [
					isAnimating() ? theme.fg("warning", ` ${spinner[frame]} `) : theme.fg("dim", " "),
					theme.fg("accent", `π ${model}`),
					separator,
					theme.fg("warning", `✦ ${thinking}`),
					separator,
					theme.fg("accent", `⌂ ${ctx.cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? ctx.cwd}`),
					...(branch ? [separator, theme.fg("success", `⑂ ${branch}`)] : []),
					separator,
					theme.fg("muted", `${contextText(ctx)} `),
				].join("");

				lines[0] = fitLine(status, width, (text) => theme.fg("border", text));
				return lines;
			}
		}

		ctx.ui.setEditorComponent((tuiInstance, theme, keybindings) =>
			new OmpEditor(tuiInstance, theme, keybindings),
		);
		syncAnimation();
	});

	pi.on("model_select", refresh);
	pi.on("thinking_level_select", refresh);
	pi.on("session_switch", refresh);
	pi.on("session_shutdown", () => {
		if (timer) clearInterval(timer);
		timer = undefined;
		tui = undefined;
		parentWorking = false;
		runningSubagents = [];
	});
}
