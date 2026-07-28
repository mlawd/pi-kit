import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import orchestrationExtension, {
  addOrchestrationActivation,
  ORCHESTRATION_ACTIVATION,
} from "../extensions/mld-orchestration.ts";

test("adds the concise orchestration activation to a system prompt", () => {
  const prompt = addOrchestrationActivation("Base system prompt");

  assert.match(prompt, /Base system prompt/);
  assert.match(prompt, /load and follow the "orchestrate" skill/);
  assert.match(prompt, /explicit approval/);
  assert.doesNotMatch(prompt, /## Phase 1: Context Gathering/);
});

test("does not duplicate the activation when a prompt already contains it", () => {
  const prompt = addOrchestrationActivation("Base system prompt");

  assert.equal(addOrchestrationActivation(prompt), prompt);
});

test("registers a before_agent_start handler", () => {
  let handler: ((event: { systemPrompt: string }) => { systemPrompt: string }) | undefined;
  const pi = {
    on(event: string, candidate: unknown) {
      assert.equal(event, "before_agent_start");
      handler = candidate as typeof handler;
    },
  } as unknown as ExtensionAPI;

  orchestrationExtension(pi);

  assert.ok(handler);
  assert.equal(handler({ systemPrompt: "Base system prompt" }).systemPrompt, [
    "Base system prompt",
    ORCHESTRATION_ACTIVATION,
  ].join("\n\n"));
});
