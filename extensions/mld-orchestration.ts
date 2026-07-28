import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const ACTIVATION_MARKER = "## pi-kit orchestration";

export const ORCHESTRATION_ACTIVATION = `${ACTIVATION_MARKER}

For any task that may modify code or repository files, load and follow the "orchestrate" skill before writing or editing. Present the plan and obtain the user's explicit approval before implementation. The "orchestrate" skill is the canonical detailed workflow; follow its required explorer, verifier, and reviewer delegation steps.`;

export function addOrchestrationActivation(systemPrompt: string): string {
  if (systemPrompt.includes(ACTIVATION_MARKER)) return systemPrompt;
  return `${systemPrompt.trimEnd()}\n\n${ORCHESTRATION_ACTIVATION}`;
}

export default function orchestrationExtension(pi: ExtensionAPI) {
  pi.on("before_agent_start", (event) => ({
    systemPrompt: addOrchestrationActivation(event.systemPrompt),
  }));
}
