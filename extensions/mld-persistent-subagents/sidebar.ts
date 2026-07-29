export const SUBAGENT_SIDEBAR_WIDTH = 36;
export const SUBAGENT_SIDEBAR_MIN_MAIN_WIDTH = 64;

export function reservedSubagentSidebarWidth(terminalWidth: number): number {
	if (!Number.isFinite(terminalWidth) || terminalWidth < SUBAGENT_SIDEBAR_MIN_MAIN_WIDTH + SUBAGENT_SIDEBAR_WIDTH) {
		return 0;
	}
	return SUBAGENT_SIDEBAR_WIDTH;
}
