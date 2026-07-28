import assert from "node:assert/strict";
import test from "node:test";
import { reconcileAgentStatus } from "../extensions/mld-persistent-subagents/status.ts";

function agent(status: "running" | "idle", currentTasks: string[]) {
  return {
    status,
    currentTasks,
    startedAt: currentTasks.length > 0 ? "2026-07-28T20:00:00.000Z" : undefined,
  } as Parameters<typeof reconcileAgentStatus>[0];
}

const settled = {
  isStreaming: false,
  isCompacting: false,
  pendingMessageCount: 0,
};

test("reconciles a completed running agent when settlement state was missed", () => {
  const current = agent("running", ["run validation"]);

  assert.equal(reconcileAgentStatus(current, settled), true);
  assert.equal(current.status, "idle");
  assert.deepEqual(current.currentTasks, []);
  assert.equal(current.startedAt, undefined);
});

test("does not mark an active or queued agent idle", () => {
  for (const state of [
    { ...settled, isStreaming: true },
    { ...settled, isCompacting: true },
    { ...settled, pendingMessageCount: 1 },
  ]) {
    const current = agent("running", ["run validation"]);

    assert.equal(reconcileAgentStatus(current, state), false);
    assert.equal(current.status, "running");
    assert.deepEqual(current.currentTasks, ["run validation"]);
  }
});

test("does not change an already idle agent", () => {
  const current = agent("idle", []);

  assert.equal(reconcileAgentStatus(current, settled), false);
  assert.equal(current.status, "idle");
});
