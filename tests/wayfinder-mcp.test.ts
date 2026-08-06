import assert from "node:assert/strict";
import test from "node:test";
import {
  WAYFINDER_ALLOWED_TOOLS,
  WAYFINDER_MCP_SOURCE_TOOLS,
  buildWayfinderMcpConfig,
  isWayfinderMcpConnected,
  isWayfinderReadyEntry,
  wayfinderMcpServerStatus,
  wayfinderToolSurfaceErrors,
} from "../extensions/mld-persistent-subagents/wayfinder-mcp.ts";

test("builds an isolated read-only codebase-memory MCP configuration", () => {
  const source = {
    mcpServers: {
      "codebase-memory-mcp": {
        command: "/usr/local/bin/codebase-memory-mcp",
        args: ["--stdio"],
        lifecycle: "lazy",
        directTools: true,
      },
      unrelated: { command: "other-server" },
    },
    settings: {
      directTools: true,
      scriptMode: true,
    },
  };

  const scoped = buildWayfinderMcpConfig(source) as {
    mcpServers: Record<string, Record<string, unknown>>;
    settings: Record<string, unknown>;
  };
  const server = scoped.mcpServers["codebase-memory-mcp"];

  assert.deepEqual(server.directTools, WAYFINDER_MCP_SOURCE_TOOLS);
  assert.deepEqual(server.includeTools, WAYFINDER_MCP_SOURCE_TOOLS);
  assert.equal(server.lifecycle, "eager");
  assert.equal(server.exposeResources, false);
  assert.equal(server.toolPrefix, "server");
  assert.equal(scoped.settings.directTools, false);
  assert.equal(scoped.settings.disableProxyTool, true);
  assert.equal(scoped.settings.scriptMode, false);
  assert.equal(scoped.settings.freezeDirectTools, true);
  assert.deepEqual(Object.keys(scoped.mcpServers), ["codebase-memory-mcp"]);
  assert.equal(source.mcpServers["codebase-memory-mcp"].lifecycle, "lazy");
});

test("rejects unusable codebase-memory MCP configurations", () => {
  assert.throws(
    () => buildWayfinderMcpConfig({ mcpServers: {} }),
    /does not define "codebase-memory-mcp"/,
  );
  assert.throws(
    () => buildWayfinderMcpConfig({ mcpServers: { "codebase-memory-mcp": { disabled: true, command: "server" } } }),
    /is disabled/,
  );
  assert.throws(
    () => buildWayfinderMcpConfig({ mcpServers: { "codebase-memory-mcp": {} } }),
    /no configured transport/,
  );
});

test("validates the wayfinder tool surface", () => {
  assert.deepEqual(
    wayfinderToolSurfaceErrors(WAYFINDER_ALLOWED_TOOLS, ["read", "grep", "find", "ls", "bash"]),
    [],
  );

  const errors = wayfinderToolSurfaceErrors(
    ["read", "grep", "find", "ls", "bash", "mcp", "codebase_memory_mcp_index_repository"],
    ["read", "grep", "find", "ls", "bash", "edit"],
  );
  assert.match(errors.join("; "), /missing required tools/);
  assert.match(errors.join("; "), /unexpected MCP tools/);
  assert.match(errors.join("; "), /unexpected active tools: edit/);
});

test("requires a live codebase-memory connection rather than cached metadata", () => {
  const connected = {
    servers: [{ name: "codebase-memory-mcp", status: "connected" }],
  };
  const cached = {
    servers: [{ name: "codebase-memory-mcp", status: "cached" }],
  };
  assert.equal(wayfinderMcpServerStatus(connected), "connected");
  assert.equal(isWayfinderMcpConnected(connected), true);
  assert.equal(isWayfinderMcpConnected(cached), false);
});

test("recognizes only the current wayfinder startup handshake", () => {
  const token = "ready-token";
  assert.equal(isWayfinderReadyEntry({
    type: "custom",
    customType: "wayfinder-mcp-ready",
    data: { token },
  }, token), true);
  assert.equal(isWayfinderReadyEntry({
    type: "custom",
    customType: "wayfinder-mcp-ready",
    data: { token: "old-token" },
  }, token), false);
});
