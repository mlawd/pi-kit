# Persistent Subagents

A global Pi extension that manages reusable specialist agents as long-lived Pi RPC sessions.

## Profiles

Standard profiles are bundled in `agents/*.md` beside the extension. Additional machine-local profiles are loaded from `~/.pi/agent/agents/*.md`; a local profile with the same frontmatter `name` replaces the bundled profile.

Profiles use Markdown with YAML frontmatter:

```markdown
---
name: wayfinder
description: Persistent read-only wayfinder
tools: read, grep, find, ls, bash
thinking: medium
---

Agent system instructions go here.
```

The bundled `wayfinder` also uses the configured `codebase-memory-mcp` server.
It receives only read-only graph exploration tools; indexing, deletion, ADR
updates, trace ingestion, the generic `mcp` proxy, and `mcpScript` are disabled.
The MCP adapter and server must be installed/configured or wayfinder startup
fails rather than silently falling back.

Agent settings are configured separately in `~/.pi/agent/pi-kit.json`:

```json
{
  "main": {
    "model": "provider/main-model",
    "thinking": "high"
  },
  "agents": {
    "wayfinder": {
      "model": "provider/wayfinder-model",
      "thinking": "medium"
    },
    "worker": {
      "model": "provider/worker-model",
      "thinking": "high"
    }
  }
}
```

`main` configures the parent Pi session. For each agent, configured `model` and
`thinking` values take precedence over legacy profile frontmatter. Omitted
values fall back to that frontmatter, then to the child Pi defaults.

## Tools

- `subagent_start` — start or reconnect a named instance
- `subagent_send` — prompt, steer, or queue a follow-up
- `subagent_status` — inspect active and dormant instances
- `subagent_read` — retrieve latest output
- `subagent_abort` — abort work while preserving context
- `subagent_compact` — compact a long-lived context
- `subagent_reset` — create a fresh context for the same instance
- `subagent_stop` — stop and optionally forget an instance

Instances retain one child conversation and session file. Instance mappings are stored in the parent Pi session and can reconnect after extension reloads or parent restarts.

By default, a completed subagent result is handed back to the parent as a hidden follow-up message. The result enters the main agent's context and wakes it without rendering the full response in the chat. Persistent `subagent_*` tool calls and results also use empty TUI renderers, so orchestration stays out of the chat window while remaining available to the main agent and session. Start an instance with `notify: false` to disable automatic handoff and retrieve its result manually with `subagent_read`.

Each instance handles one active stream. Use separate names such as `warden-security` and `warden-performance` for parallel work.

The companion global extension `~/.pi/agent/extensions/mld-subagent-monitor.ts` displays running agents in an animated widget above the editor. The compact footer also shows active agent names.

Run `/reload` after changing the extension, monitor, or profiles.
