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

Concrete model choices are machine-local and are managed in
`~/dotfiles/.pi/agent/subagents.json`.

Model resolution order is:

1. `models[profileName]` in `subagents.json`
2. `defaultModel` in `subagents.json`
3. Legacy `model:` profile frontmatter
4. The child Pi process's normal default model

`subagents.json` should contain model IDs only, never credentials.

## Installation and configuration

Runtime setup is managed by the companion dotfiles repository, not by scripts in
this package. It Stows `~/.pi/agent/settings.json` and
`~/.pi/agent/subagents.json` from `~/dotfiles/.pi/agent/`.

The managed settings install this package from its public Git URL:

```json
"https://github.com/mlawd/pi-kit"
```

Pi loads the package and its declared extensions and skills from `settings.json`.
The installed orchestration extension injects its activation guidance into the
parent session; no global `AGENTS.md` symlink is required.

## Validation

```bash
npm test
npm run check
```

The package is intended to be installed from a local checkout or private Git source. Pi package extensions execute with full user permissions; keep the repository private and review changes before updating another machine.
