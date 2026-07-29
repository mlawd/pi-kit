import assert from "node:assert/strict";
import test from "node:test";
import {
	SUBAGENT_SIDEBAR_MIN_MAIN_WIDTH,
	SUBAGENT_SIDEBAR_WIDTH,
	reservedSubagentSidebarWidth,
} from "../extensions/mld-persistent-subagents/sidebar.ts";

test("reserves sidebar width only when the main pane remains usable", () => {
	assert.equal(reservedSubagentSidebarWidth(SUBAGENT_SIDEBAR_MIN_MAIN_WIDTH + SUBAGENT_SIDEBAR_WIDTH), SUBAGENT_SIDEBAR_WIDTH);
	assert.equal(reservedSubagentSidebarWidth(SUBAGENT_SIDEBAR_MIN_MAIN_WIDTH + SUBAGENT_SIDEBAR_WIDTH - 1), 0);
});

test("does not reserve sidebar width for invalid terminal measurements", () => {
	assert.equal(reservedSubagentSidebarWidth(Number.NaN), 0);
	assert.equal(reservedSubagentSidebarWidth(Number.POSITIVE_INFINITY), 0);
});
