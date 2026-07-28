export type ReconciliationAgentStatus = "dormant" | "starting" | "idle" | "running" | "failed";

export interface ReconciliationAgent {
  status: ReconciliationAgentStatus;
  currentTasks: string[];
  startedAt?: string;
}

export interface ReconciliationState {
  isStreaming: boolean;
  isCompacting: boolean;
  pendingMessageCount: number;
}

export function reconcileAgentStatus(agent: ReconciliationAgent, state: ReconciliationState): boolean {
  if (state.isStreaming || state.isCompacting || state.pendingMessageCount > 0) return false;
  if (agent.status !== "running" && agent.currentTasks.length === 0) return false;

  agent.status = "idle";
  agent.currentTasks = [];
  agent.startedAt = undefined;
  return true;
}
