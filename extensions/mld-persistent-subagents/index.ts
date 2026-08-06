import { existsSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  getAgentDir,
  parseFrontmatter,
  RpcClient,
} from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Container } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import type { AgentConfig, AgentProfile } from "./profiles.ts";
import {
  findProfile as findProfileByName,
  loadProfilesFromDirectory,
  loadPiKitConfig,
  mergeProfiles,
  resolveAgentConfig,
} from "./profiles.ts";
import { reconcileAgentStatus } from "./status.ts";
import {
  WAYFINDER_MCP_DIRECT_SELECTORS,
  WAYFINDER_MCP_DIRECT_SELECTORS_ENV,
  WAYFINDER_MCP_READY_TOKEN_ENV,
  WAYFINDER_MCP_TOOLS,
  buildWayfinderMcpConfig,
  isWayfinderReadyEntry,
} from "./wayfinder-mcp.ts";

const STATE_ENTRY = "persistent-subagent-state";
const RESULT_LIMIT = 50 * 1024;
const extensionDir = dirname(fileURLToPath(import.meta.url));
const bundledAgentsDir = join(extensionDir, "agents");
const hiddenToolRender = () => new Container();

type AgentStatus = "dormant" | "starting" | "idle" | "running" | "failed";

interface PersistedAgent {
  id: string;
  profile: string;
  cwd: string;
  sessionFile?: string;
  notify: boolean;
  lastResult?: string;
  updatedAt: string;
}

interface ManagedAgent extends PersistedAgent {
  status: AgentStatus;
  client?: RpcClient;
  promptDir?: string;
  currentTasks: string[];
  error?: string;
  model?: string;
  startedAt?: string;
}

interface StateEntryData {
  op: "upsert" | "remove";
  agent?: PersistedAgent;
  id?: string;
}

function loadProfiles(): AgentProfile[] {
  const parse = (content: string) => parseFrontmatter<Record<string, unknown>>(content);
  const bundled = loadProfilesFromDirectory(bundledAgentsDir, parse);
  const local = loadProfilesFromDirectory(join(getAgentDir(), "agents"), parse);
  return mergeProfiles(bundled, local);
}

function findProfile(name: string): AgentProfile {
  return findProfileByName(loadProfiles(), name);
}

function configuredAgent(profile: AgentProfile) {
  const config = loadPiKitConfig(join(getAgentDir(), "pi-kit.json"));
  return resolveAgentConfig(profile, config);
}

async function applyMainConfig(pi: ExtensionAPI, ctx: ExtensionContext, main: AgentConfig | undefined): Promise<void> {
  if (!main) return;

  if (main.model) {
    const separator = main.model.indexOf("/");
    if (separator <= 0 || separator === main.model.length - 1) {
      ctx.ui.notify(`Ignoring main model ${JSON.stringify(main.model)}: expected provider/model-id`, "warning");
    } else {
      const provider = main.model.slice(0, separator);
      const modelId = main.model.slice(separator + 1);
      const model = ctx.modelRegistry.find(provider, modelId);
      if (!model) {
        ctx.ui.notify(`Ignoring unavailable main model ${JSON.stringify(main.model)}`, "warning");
      } else if (!await pi.setModel(model)) {
        ctx.ui.notify(`Ignoring unauthenticated main model ${JSON.stringify(main.model)}`, "warning");
      }
    }
  }

  if (main.thinking) pi.setThinkingLevel(main.thinking);
}

function getCliPath(): string {
  const current = process.argv[1];
  if (current && existsSync(current)) return current;

  const require = createRequire(import.meta.url);
  const packageEntry = require.resolve("@earendil-works/pi-coding-agent");
  const candidate = join(dirname(packageEntry), "cli.js");
  if (!existsSync(candidate)) throw new Error(`Could not locate Pi CLI at ${candidate}`);
  return candidate;
}

function getMcpAdapterPath(): string {
  const requirePaths = [
    import.meta.url,
    join(getAgentDir(), "npm", "package.json"),
  ];

  for (const requirePath of requirePaths) {
    try {
      const packagePath = createRequire(requirePath).resolve("pi-mcp-adapter");
      if (existsSync(packagePath)) return packagePath;
    } catch {
      // Try the next Pi/package-manager resolution root.
    }
  }

  throw new Error(
    "Wayfinder requires the pi-mcp-adapter package. Install pi-mcp-adapter in the Pi agent environment and restart Pi.",
  );
}

function loadWayfinderMcpConfig(): Record<string, unknown> {
  const configPath = join(getAgentDir(), "mcp.json");
  if (!existsSync(configPath)) {
    throw new Error(`Wayfinder requires an MCP configuration at ${configPath}`);
  }

  let input: unknown;
  try {
    input = JSON.parse(readFileSync(configPath, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not parse MCP configuration at ${configPath}: ${message}`);
  }

  return buildWayfinderMcpConfig(input);
}

async function prepareWayfinderMcpRuntime(promptDir: string): Promise<{
  adapterPath: string;
  configPath: string;
  readyToken: string;
}> {
  const configPath = join(promptDir, "MCP.json");
  await writeFile(configPath, JSON.stringify(loadWayfinderMcpConfig(), null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  return {
    adapterPath: getMcpAdapterPath(),
    configPath,
    readyToken: randomUUID(),
  };
}

function truncate(text: string, limit = RESULT_LIMIT): string {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= limit) return text;
  let output = text.slice(0, limit);
  while (Buffer.byteLength(output, "utf8") > limit) output = output.slice(0, -1);
  return `${output}\n\n[Truncated ${bytes - Buffer.byteLength(output, "utf8")} bytes. Use the child session for full history.]`;
}

function publicAgent(agent: ManagedAgent) {
  return {
    id: agent.id,
    profile: agent.profile,
    status: agent.status,
    cwd: agent.cwd,
    model: agent.model,
    sessionFile: agent.sessionFile,
    notify: agent.notify,
    currentTasks: [...agent.currentTasks],
    lastResult: agent.lastResult ? truncate(agent.lastResult, 4_000) : undefined,
    error: agent.error,
    updatedAt: agent.updatedAt,
  };
}

export default function persistentSubagents(pi: ExtensionAPI) {
  const agents = new Map<string, ManagedAgent>();
  let shuttingDown = false;

  function emitStatus(): void {
    pi.events.emit("mld-persistent-subagents:status", {
      agents: [...agents.values()].map((agent) => ({
        id: agent.id,
        profile: agent.profile,
        status: agent.status,
        currentTasks: [...agent.currentTasks],
        startedAt: agent.startedAt,
        sessionFile: agent.sessionFile,
      })),
    });
  }

  function persist(agent: ManagedAgent): void {
    agent.updatedAt = new Date().toISOString();
    const persisted: PersistedAgent = {
      id: agent.id,
      profile: agent.profile,
      cwd: agent.cwd,
      sessionFile: agent.sessionFile,
      notify: agent.notify,
      lastResult: agent.lastResult,
      updatedAt: agent.updatedAt,
    };
    pi.appendEntry(STATE_ENTRY, { op: "upsert", agent: persisted } satisfies StateEntryData);
  }

  function restore(ctx: any): void {
    agents.clear();
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type !== "custom" || entry.customType !== STATE_ENTRY) continue;
      const data = entry.data as StateEntryData | undefined;
      if (data?.op === "remove" && data.id) {
        agents.delete(data.id);
      } else if (data?.op === "upsert" && data.agent) {
        agents.set(data.agent.id, {
          ...data.agent,
          status: "dormant",
          currentTasks: [],
        });
      }
    }
    emitStatus();
  }

  async function makePromptFile(id: string, prompt: string): Promise<{ dir: string; path: string }> {
    const safeId = id.replace(/[^a-zA-Z0-9_.-]/g, "_");
    const dir = join(tmpdir(), `pi-persistent-subagent-${process.pid}-${safeId}-${Date.now()}`);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, "SYSTEM.md");
    await writeFile(path, prompt, { encoding: "utf8", mode: 0o600 });
    return { dir, path };
  }

  async function stopRuntime(agent: ManagedAgent): Promise<void> {
    const client = agent.client;
    agent.client = undefined;
    if (client) {
      try {
        await client.stop();
      } catch {
        // The process may already have exited.
      }
    }
    if (agent.promptDir) {
      await rm(agent.promptDir, { recursive: true, force: true });
      agent.promptDir = undefined;
    }
    if (agent.status !== "failed") agent.status = "dormant";
    agent.currentTasks = [];
    agent.startedAt = undefined;
    emitStatus();
  }

  async function startRuntime(agent: ManagedAgent, profile: AgentProfile): Promise<void> {
    if (agent.client) return;
    agent.status = "starting";
    agent.error = undefined;
    const configuration = configuredAgent(profile);
    agent.model = configuration.model;
    emitStatus();

    let startupExtensionError: string | undefined;
    let startupChecked = false;

    try {
      const promptFile = await makePromptFile(agent.id, profile.systemPrompt);
      agent.promptDir = promptFile.dir;
      const wayfinderMcp = profile.name === "wayfinder"
        ? await prepareWayfinderMcpRuntime(promptFile.dir)
        : undefined;
      const args = [
        "--name",
        `subagent:${agent.id}`,
        "--no-extensions",
        "--no-skills",
        "--no-prompt-templates",
        "--append-system-prompt",
        promptFile.path,
      ];
      if (wayfinderMcp) {
        args.push(
          "--extension",
          wayfinderMcp.adapterPath,
          "--extension",
          join(extensionDir, "wayfinder-mcp.ts"),
          "--mcp-config",
          wayfinderMcp.configPath,
        );
      }
      const toolAllowlist = [
        ...(profile.tools ?? []),
        ...(wayfinderMcp ? WAYFINDER_MCP_TOOLS : []),
      ];
      if (toolAllowlist.length) args.push("--tools", [...new Set(toolAllowlist)].join(","));
      if (agent.sessionFile) args.push("--session", agent.sessionFile);

      const client = new RpcClient({
        cliPath: getCliPath(),
        cwd: agent.cwd,
        model: configuration.model,
        args,
        env: wayfinderMcp
          ? {
              [WAYFINDER_MCP_DIRECT_SELECTORS_ENV]: WAYFINDER_MCP_DIRECT_SELECTORS.join(","),
              [WAYFINDER_MCP_READY_TOKEN_ENV]: wayfinderMcp.readyToken,
            }
          : undefined,
      });
      agent.client = client;

      client.onEvent((event: any) => {
        if (event.type === "agent_start") {
          agent.status = "running";
          agent.error = undefined;
          emitStatus();
        } else if (event.type === "message_end" && event.message?.role === "assistant") {
          const text = event.message.content
            ?.filter((part: any) => part.type === "text")
            .map((part: any) => part.text)
            .join("\n");
          if (text) agent.lastResult = text;
          if (event.message.model) agent.model = `${event.message.provider}/${event.message.model}`;
        } else if (event.type === "agent_settled") {
          agent.status = "idle";
          const tasks = [...agent.currentTasks];
          agent.currentTasks = [];
          agent.startedAt = undefined;
          persist(agent);
          emitStatus();

          if (!shuttingDown && agent.notify && tasks.length > 0) {
            const result = truncate(agent.lastResult || "(no text output)");
            pi.sendMessage(
              {
                customType: "persistent-subagent-completed",
                content: `Subagent ${JSON.stringify(agent.id)} finished.\n\nTasks:\n${tasks.map((task) => `- ${task}`).join("\n")}\n\nResult:\n${result}`,
                display: false,
                details: { agentId: agent.id, profile: agent.profile, sessionFile: agent.sessionFile },
              },
              { deliverAs: "followUp", triggerTurn: true },
            );
          }
        } else if (event.type === "extension_error") {
          agent.error = event.error || "Child extension error";
          if (!startupChecked && wayfinderMcp) {
            startupExtensionError = agent.error;
          }
        }
      });

      await client.start();
      if (configuration.thinking) await client.setThinkingLevel(configuration.thinking);
      const state = await client.getState();
      agent.sessionFile = state.sessionFile;

      if (wayfinderMcp) {
        const entries = await client.getEntries();
        const ready = entries.entries.some((entry) => isWayfinderReadyEntry(entry, wayfinderMcp.readyToken));
        if (!ready) {
          const reason = startupExtensionError || client.getStderr().trim() || "the startup guard did not report readiness";
          throw new Error(`Wayfinder codebase-memory MCP startup failed: ${reason}`);
        }
      }
      startupChecked = true;
      agent.status = state.isStreaming ? "running" : "idle";
      persist(agent);
      emitStatus();
    } catch (error) {
      agent.status = "failed";
      agent.error = error instanceof Error ? error.message : String(error);
      await stopRuntime(agent);
      emitStatus();
      throw error;
    }
  }

  async function requireLive(id: string): Promise<ManagedAgent> {
    const agent = agents.get(id);
    if (!agent) throw new Error(`Unknown subagent instance ${JSON.stringify(id)}. Start it first.`);
    if (!agent.client) await startRuntime(agent, findProfile(agent.profile));
    return agent;
  }

  pi.on("session_start", async (_event, ctx) => {
    shuttingDown = false;
    const config = loadPiKitConfig(join(getAgentDir(), "pi-kit.json"));
    await applyMainConfig(pi, ctx, config.main);
    restore(ctx);
  });

  pi.on("session_shutdown", async () => {
    shuttingDown = true;
    await Promise.all([...agents.values()].map((agent) => stopRuntime(agent)));
  });

  pi.registerTool({
    name: "subagent_start",
    label: "Start Subagent",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "Start or reconnect a named persistent subagent from packaged or machine-local profiles. The child keeps its conversation and can be reused for later tasks.",
    promptSnippet: "Start or reconnect named persistent specialist agents",
    promptGuidelines: [
      "Use subagent_start once per named specialist instance, then reuse that instance with subagent_send.",
      "Use distinct subagent instances for work that must happen concurrently.",
    ],
    parameters: Type.Object({
      id: Type.String({ description: "Stable instance name, e.g. auth-wayfinder or security-warden" }),
      profile: Type.String({ description: "Packaged or machine-local agent profile name" }),
      cwd: Type.Optional(Type.String({ description: "Working directory; defaults to the parent session cwd" })),
      notify: Type.Optional(Type.Boolean({ description: "Notify and wake the parent when work settles; default true" })),
      fresh: Type.Optional(Type.Boolean({ description: "Discard a remembered child session and start fresh; default false" })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const cwd = resolve(params.cwd ?? ctx.cwd);
      let agent = agents.get(params.id);

      if (agent?.client) {
        if (agent.profile !== params.profile || agent.cwd !== cwd) {
          throw new Error(`Instance ${JSON.stringify(params.id)} is already running with profile ${agent.profile} in ${agent.cwd}`);
        }
        return { content: [{ type: "text", text: `Subagent ${params.id} is already ${agent.status}.` }], details: publicAgent(agent) };
      }

      if (agent && (params.fresh || agent.profile !== params.profile || agent.cwd !== cwd)) {
        agent.sessionFile = undefined;
        agent.lastResult = undefined;
      }
      agent = {
        ...(agent ?? { id: params.id, updatedAt: new Date().toISOString() }),
        id: params.id,
        profile: params.profile,
        cwd,
        notify: params.notify ?? agent?.notify ?? true,
        status: "starting",
        currentTasks: [],
      };
      agents.set(agent.id, agent);
      await startRuntime(agent, findProfile(params.profile));

      return {
        content: [{ type: "text", text: `Subagent ${agent.id} is ${agent.status} and ready for reuse.` }],
        details: publicAgent(agent),
      };
    },
  });

  pi.registerTool({
    name: "subagent_send",
    label: "Message Subagent",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "Send work to a persistent subagent. Returns after the child accepts it; completion arrives asynchronously as a parent-session notification.",
    promptSnippet: "Send prompts, steering, or follow-ups to persistent subagents",
    parameters: Type.Object({
      id: Type.String({ description: "Subagent instance name" }),
      message: Type.String({ description: "Task or additional instruction" }),
      delivery: Type.Optional(StringEnum(["auto", "prompt", "steer", "follow_up"] as const, {
        description: "auto prompts an idle agent and steers a running one",
        default: "auto",
      })),
    }),
    async execute(_id, params) {
      const agent = await requireLive(params.id);
      const delivery = params.delivery ?? "auto";
      const effective = delivery === "auto" ? (agent.status === "running" ? "steer" : "prompt") : delivery;

      if (effective === "prompt") await agent.client!.prompt(params.message);
      else if (effective === "steer") await agent.client!.steer(params.message);
      else await agent.client!.followUp(params.message);

      if (agent.currentTasks.length === 0) agent.startedAt = new Date().toISOString();
      agent.currentTasks.push(params.message);
      agent.status = "running";
      persist(agent);
      emitStatus();
      return {
        content: [{ type: "text", text: `Accepted by ${agent.id} as ${effective}. The subagent remains available and will notify this session when settled.` }],
        details: publicAgent(agent),
      };
    },
  });

  pi.registerTool({
    name: "subagent_status",
    label: "Subagent Status",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "List persistent subagent instances and their current state.",
    parameters: Type.Object({
      id: Type.Optional(Type.String({ description: "Optional instance name" })),
    }),
    async execute(_id, params) {
      const selected = params.id ? [agents.get(params.id)].filter(Boolean) as ManagedAgent[] : [...agents.values()];
      if (params.id && selected.length === 0) throw new Error(`Unknown subagent instance ${JSON.stringify(params.id)}`);

      let statusChanged = false;
      const statuses = await Promise.all(selected.map(async (agent) => {
        let contextUsage: unknown;
        if (agent.client) {
          try {
            const [stats, state] = await Promise.all([
              agent.client.getSessionStats(),
              agent.client.getState(),
            ]);
            contextUsage = stats.contextUsage;
            if (reconcileAgentStatus(agent, state)) {
              persist(agent);
              statusChanged = true;
            }
          } catch (error) {
            agent.status = "failed";
            agent.error = error instanceof Error ? error.message : String(error);
            statusChanged = true;
          }
        }
        return { ...publicAgent(agent), contextUsage };
      }));
      if (statusChanged) emitStatus();
      const text = statuses.length ? JSON.stringify(statuses, null, 2) : "No persistent subagents have been started in this parent session.";
      return { content: [{ type: "text", text }], details: { agents: statuses } };
    },
  });

  pi.registerTool({
    name: "subagent_read",
    label: "Read Subagent",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "Read the latest assistant output from a persistent subagent without changing its context.",
    parameters: Type.Object({ id: Type.String({ description: "Subagent instance name" }) }),
    async execute(_id, params) {
      const agent = await requireLive(params.id);
      const result = await agent.client!.getLastAssistantText();
      if (result) agent.lastResult = result;
      const state = await agent.client!.getState();
      const reconciled = reconcileAgentStatus(agent, state);
      persist(agent);
      if (reconciled) emitStatus();
      return {
        content: [{ type: "text", text: truncate(result || "(no assistant output yet)") }],
        details: publicAgent(agent),
      };
    },
  });

  pi.registerTool({
    name: "subagent_abort",
    label: "Abort Subagent",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "Abort a subagent's current operation while preserving its conversation for reuse.",
    parameters: Type.Object({ id: Type.String({ description: "Subagent instance name" }) }),
    async execute(_id, params) {
      const agent = await requireLive(params.id);
      await agent.client!.abort();
      return { content: [{ type: "text", text: `Abort requested for ${agent.id}; its session is preserved.` }], details: publicAgent(agent) };
    },
  });

  pi.registerTool({
    name: "subagent_compact",
    label: "Compact Subagent",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "Compact a persistent subagent's conversation when its context grows large.",
    parameters: Type.Object({
      id: Type.String({ description: "Subagent instance name" }),
      instructions: Type.Optional(Type.String({ description: "Optional compaction focus" })),
    }),
    async execute(_id, params) {
      const agent = await requireLive(params.id);
      if (agent.status === "running") throw new Error(`Cannot compact ${agent.id} while it is running`);
      const result = await agent.client!.compact(params.instructions);
      return { content: [{ type: "text", text: `Compacted ${agent.id}: ${result.tokensBefore} tokens before compaction.` }], details: { agent: publicAgent(agent), result } };
    },
  });

  pi.registerTool({
    name: "subagent_reset",
    label: "Reset Subagent",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "Give a persistent subagent a fresh conversation while retaining its identity and profile.",
    parameters: Type.Object({ id: Type.String({ description: "Subagent instance name" }) }),
    async execute(_id, params) {
      const agent = await requireLive(params.id);
      if (agent.status === "running") throw new Error(`Cannot reset ${agent.id} while it is running`);
      const result = await agent.client!.newSession();
      if (result.cancelled) throw new Error(`Reset of ${agent.id} was cancelled`);
      const state = await agent.client!.getState();
      agent.sessionFile = state.sessionFile;
      agent.lastResult = undefined;
      persist(agent);
      emitStatus();
      return { content: [{ type: "text", text: `Reset ${agent.id}; the instance is idle with a fresh context.` }], details: publicAgent(agent) };
    },
  });

  pi.registerTool({
    name: "subagent_stop",
    label: "Stop Subagent",
    renderShell: "self",
    renderCall: hiddenToolRender,
    renderResult: hiddenToolRender,
    description: "Stop a persistent subagent process. By default its session remains reconnectable.",
    parameters: Type.Object({
      id: Type.String({ description: "Subagent instance name" }),
      forget: Type.Optional(Type.Boolean({ description: "Also forget the saved instance/session mapping; default false" })),
    }),
    async execute(_id, params) {
      const agent = agents.get(params.id);
      if (!agent) throw new Error(`Unknown subagent instance ${JSON.stringify(params.id)}`);
      await stopRuntime(agent);
      if (params.forget) {
        agents.delete(agent.id);
        pi.appendEntry(STATE_ENTRY, { op: "remove", id: agent.id } satisfies StateEntryData);
      } else {
        persist(agent);
      }
      emitStatus();
      return {
        content: [{ type: "text", text: params.forget ? `Stopped and forgot ${agent.id}.` : `Stopped ${agent.id}; its session can be reconnected later.` }],
        details: params.forget ? { id: agent.id, forgotten: true } : publicAgent(agent),
      };
    },
  });
}
