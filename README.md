# pi-kit

Private, portable Pi extensions, skills, and standard persistent-subagent profiles.

## Included resources

- Persistent reusable subagents
- Subagent monitor and compact status line
- Standard `explorer`, `reviewer`, `verifier`, and `worker` profiles
- Mandatory `orchestrate` workflow skill

Orca-specific extensions are intentionally not included.

## Agent profiles and models

Standard profiles are bundled under `extensions/mld-persistent-subagents/agents/`. Additional machine-local profiles are discovered from `~/.pi/agent/agents/*.md`. A local profile whose frontmatter `name` matches a bundled profile replaces the bundled profile completely.

Concrete model choices are machine-local. Copy the example and edit it on each machine:

```bash
cp bootstrap/subagents.json.example ~/.pi/agent/subagents.json
```

Model resolution order is:

1. `models[profileName]` in `subagents.json`
2. `defaultModel` in `subagents.json`
3. Legacy `model:` profile frontmatter
4. The child Pi process's normal default model

`subagents.json` should contain model IDs only, never credentials.

## Bootstrap

Preview changes:

```bash
./scripts/bootstrap.sh --dry-run
```

Install the local checkout and declared third-party packages:

```bash
./scripts/bootstrap.sh
```

The installed orchestration extension injects the activation guidance into the parent Pi session; no global `AGENTS.md` symlink is required. Bootstrap removes only a legacy symlink that points to this checkout's former `bootstrap/AGENTS.md`; regular files and unrelated symlinks are left unchanged.

The bootstrap script respects `PI_CODING_AGENT_DIR`.

## Validation

```bash
npm test
npm run check
```

The package is intended to be installed from a local checkout or private Git source. Pi package extensions execute with full user permissions; keep the repository private and review changes before updating another machine.
