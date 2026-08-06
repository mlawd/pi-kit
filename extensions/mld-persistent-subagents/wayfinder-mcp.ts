import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const WAYFINDER_MCP_SERVER = "codebase-memory-mcp";

export const WAYFINDER_BUILTIN_TOOLS = [
  "read",
  "grep",
  "find",
  "ls",
  "bash",
] as const;

export const WAYFINDER_MCP_SOURCE_TOOLS = [
  "search_graph",
  "query_graph",
  "trace_path",
  "get_code_snippet",
  "get_graph_schema",
  "get_architecture",
  "search_code",
  "list_projects",
  "index_status",
  "detect_changes",
] as const;

export const WAYFINDER_MCP_TOOLS = [
  "codebase_memory_mcp_search_graph",
  "codebase_memory_mcp_query_graph",
  "codebase_memory_mcp_trace_path",
  "codebase_memory_mcp_get_code_snippet",
  "codebase_memory_mcp_get_graph_schema",
  "codebase_memory_mcp_get_architecture",
  "codebase_memory_mcp_search_code",
  "codebase_memory_mcp_list_projects",
  "codebase_memory_mcp_index_status",
  "codebase_memory_mcp_detect_changes",
] as const;

export const WAYFINDER_ALLOWED_TOOLS = [
  ...WAYFINDER_BUILTIN_TOOLS,
  ...WAYFINDER_MCP_TOOLS,
] as const;

export const WAYFINDER_MCP_DIRECT_SELECTORS = WAYFINDER_MCP_SOURCE_TOOLS.map(
  (tool) => `${WAYFINDER_MCP_SERVER}/${tool}`,
);

export const WAYFINDER_MCP_READY_ENTRY = "wayfinder-mcp-ready";
export const WAYFINDER_MCP_STATUS_EVENT = "pi-mcp-adapter/status/v1";
export const WAYFINDER_MCP_DIRECT_SELECTORS_ENV = "MCP_DIRECT_TOOLS";
export const WAYFINDER_MCP_READY_TOKEN_ENV = "PI_KIT_WAYFINDER_MCP_READY_TOKEN";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;
}

export function buildWayfinderMcpConfig(input: unknown): JsonRecord {
  const root = asRecord(input);
  const servers = asRecord(root?.mcpServers);
  const sourceServer = asRecord(servers?.[WAYFINDER_MCP_SERVER]);
  if (!sourceServer) {
    throw new Error(`MCP configuration does not define ${JSON.stringify(WAYFINDER_MCP_SERVER)}`);
  }
  if (sourceServer.disabled === true) {
    throw new Error(`MCP server ${JSON.stringify(WAYFINDER_MCP_SERVER)} is disabled`);
  }

  const hasTransport = ["command", "url", "socket"].some((key) => {
    const value = sourceServer[key];
    return typeof value === "string" && value.trim().length > 0;
  });
  if (!hasTransport) {
    throw new Error(`MCP server ${JSON.stringify(WAYFINDER_MCP_SERVER)} has no configured transport`);
  }

  const settings = asRecord(root?.settings);
  return {
    mcpServers: {
      [WAYFINDER_MCP_SERVER]: {
        ...sourceServer,
        directTools: [...WAYFINDER_MCP_SOURCE_TOOLS],
        includeTools: [...WAYFINDER_MCP_SOURCE_TOOLS],
        toolPrefix: "server",
        exposeResources: false,
        lifecycle: "eager",
      },
    },
    settings: {
      ...settings,
      toolPrefix: "server",
      directTools: false,
      disableProxyTool: true,
      scriptMode: false,
      freezeDirectTools: true,
    },
  };
}

export function wayfinderToolSurfaceErrors(
  allToolNames: readonly string[],
  activeToolNames: readonly string[],
): string[] {
  const allowed = new Set<string>(WAYFINDER_ALLOWED_TOOLS);
  const all = new Set(allToolNames);
  const errors: string[] = [];

  const missing = WAYFINDER_ALLOWED_TOOLS.filter((name) => !all.has(name));
  if (missing.length > 0) errors.push(`missing required tools: ${missing.join(", ")}`);

  const unexpectedMcp = allToolNames.filter((name) =>
    name === "mcp" ||
    name === "mcpScript" ||
    (name.startsWith("codebase_memory_mcp_") && !allowed.has(name)),
  );
  if (unexpectedMcp.length > 0) {
    errors.push(`unexpected MCP tools: ${[...new Set(unexpectedMcp)].join(", ")}`);
  }

  const unexpectedActive = activeToolNames.filter((name) => !allowed.has(name));
  if (unexpectedActive.length > 0) {
    errors.push(`unexpected active tools: ${[...new Set(unexpectedActive)].join(", ")}`);
  }

  return errors;
}

export function isWayfinderReadyEntry(entry: unknown, token: string): boolean {
  const value = asRecord(entry);
  const data = asRecord(value?.data);
  return value?.type === "custom" &&
    value.customType === WAYFINDER_MCP_READY_ENTRY &&
    data?.token === token;
}

export function wayfinderMcpServerStatus(snapshot: unknown): string | undefined {
  const value = asRecord(snapshot);
  const servers = value?.servers;
  if (!Array.isArray(servers)) return undefined;
  const server = servers
    .map((entry) => asRecord(entry))
    .find((entry) => entry?.name === WAYFINDER_MCP_SERVER);
  return typeof server?.status === "string" ? server.status : undefined;
}

export function isWayfinderMcpConnected(snapshot: unknown): boolean {
  return wayfinderMcpServerStatus(snapshot) === "connected";
}

export default function wayfinderMcpGuard(pi: ExtensionAPI): void {
  let latestStatus: unknown;
  pi.events.on(WAYFINDER_MCP_STATUS_EVENT, (snapshot) => {
    latestStatus = snapshot;
  });

  const waitForLiveConnection = (): Promise<void> => {
    if (isWayfinderMcpConnected(latestStatus)) return Promise.resolve();

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        unsubscribe();
        if (error) reject(error);
        else resolve();
      };
      const onStatus = (snapshot: unknown): void => {
        latestStatus = snapshot;
        const status = wayfinderMcpServerStatus(snapshot);
        if (status === "connected") finish();
        else if (status === "failed" || status === "needs-auth" || status === "disabled") {
          finish(new Error(`Wayfinder codebase-memory MCP server status is ${status}`));
        }
      };
      const unsubscribe = pi.events.on(WAYFINDER_MCP_STATUS_EVENT, onStatus);
      const timeout = setTimeout(() => {
        const status = wayfinderMcpServerStatus(latestStatus);
        finish(new Error(
          `Wayfinder codebase-memory MCP server did not connect${status ? ` (status: ${status})` : ""}`,
        ));
      }, 30_000);
      onStatus(latestStatus);
    });
  };

  pi.on("session_start", async () => {
    await waitForLiveConnection();

    const allToolNames = pi.getAllTools().map((tool) => tool.name);
    const activeToolNames = pi.getActiveTools();
    const errors = wayfinderToolSurfaceErrors(allToolNames, activeToolNames);
    if (errors.length > 0) {
      throw new Error(`Wayfinder codebase-memory MCP is unavailable: ${errors.join("; ")}`);
    }

    const token = process.env[WAYFINDER_MCP_READY_TOKEN_ENV]?.trim();
    if (!token) {
      throw new Error(`Missing ${WAYFINDER_MCP_READY_TOKEN_ENV} startup handshake token`);
    }

    pi.setActiveTools([...WAYFINDER_ALLOWED_TOOLS]);
    pi.appendEntry(WAYFINDER_MCP_READY_ENTRY, { token });
  });
}
