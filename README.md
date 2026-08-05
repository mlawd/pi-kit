# pi-kit

Private, portable Pi extensions, skills, and standard persistent-subagent profiles.

## Included resources

- Persistent reusable subagents
- Subagent monitor and compact status line
- Standard `wayfinder` and `warden` profiles
- Mandatory `orchestrate` workflow skill

Orca-specific extensions are intentionally not included.

## Agent profiles and models

Standard profiles are bundled under `extensions/mld-persistent-subagents/agents/`. Additional machine-local profiles are discovered from `~/.pi/agent/agents/*.md`. A local profile whose frontmatter `name` matches a bundled profile replaces the bundled profile completely.

Agent settings are machine-local and are managed in
`~/dotfiles/.pi/agent/pi-kit.json`:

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
    }
  }
}
```

`main` enforces the parent Pi session's model and thinking level whenever a
session starts, reloads, resumes, or forks. If its model is unavailable or
unauthenticated, Pi keeps the current model and shows a warning. For each
entry in `agents`, configured `model` and `thinking` values take precedence
over legacy profile frontmatter; omitted values continue to use that
frontmatter and then Pi's normal child defaults. `pi-kit.json` must never
contain credentials.

Renamed profiles require matching updates to machine-local profile frontmatter,
`pi-kit.json` agent keys, and persisted instances before they are restarted;
profile lookup is exact and no compatibility aliases are provided.

## Installation and configuration

Runtime setup is managed by the companion dotfiles repository, not by scripts in
this package. It Stows `~/.pi/agent/settings.json` and
`~/.pi/agent/pi-kit.json` from `~/dotfiles/.pi/agent/`.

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
