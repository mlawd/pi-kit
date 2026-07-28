#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$repo_root"

node -e 'JSON.parse(require("node:fs").readFileSync("package.json", "utf8"))'
bash -n scripts/check.sh
node --test tests/*.test.ts

for required in \
  extensions/mld-orchestration.ts \
  extensions/mld-persistent-subagents/index.ts \
  extensions/mld-persistent-subagents/profiles.ts \
  extensions/mld-persistent-subagents/status.ts \
  extensions/mld-persistent-subagents/agents/explorer.md \
  extensions/mld-persistent-subagents/agents/reviewer.md \
  extensions/mld-persistent-subagents/agents/verifier.md \
  extensions/mld-persistent-subagents/agents/worker.md \
  extensions/mld-status-line.ts \
  extensions/mld-subagent-monitor.ts \
  skills/orchestrate/SKILL.md; do
  [[ -f "$required" ]] || { echo "Missing required package file: $required" >&2; exit 1; }
done

if find extensions -iname '*orca*' -print -quit | grep -q .; then
  echo "Orca resources must not be included" >&2
  exit 1
fi

pack_json=$(mktemp)
trap 'rm -f "$pack_json"' EXIT
npm pack --dry-run --json >"$pack_json"
node - "$pack_json" <<'NODE'
const fs = require("node:fs");
const report = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const files = new Set(report[0].files.map((entry) => entry.path));
for (const required of [
  "extensions/mld-orchestration.ts",
  "extensions/mld-persistent-subagents/index.ts",
  "extensions/mld-persistent-subagents/profiles.ts",
  "extensions/mld-persistent-subagents/status.ts",
  "extensions/mld-persistent-subagents/agents/explorer.md",
  "extensions/mld-persistent-subagents/agents/reviewer.md",
  "extensions/mld-persistent-subagents/agents/verifier.md",
  "extensions/mld-persistent-subagents/agents/worker.md",
  "extensions/mld-status-line.ts",
  "extensions/mld-subagent-monitor.ts",
  "skills/orchestrate/SKILL.md",
]) {
  if (!files.has(required)) throw new Error(`npm pack omitted ${required}`);
}
for (const file of files) {
  if (file.startsWith("bootstrap/") || file.startsWith("scripts/")) {
    throw new Error(`npm pack included runtime setup file: ${file}`);
  }
  if (file.toLowerCase().includes("orca")) {
    throw new Error(`npm pack included Orca resource: ${file}`);
  }
}
NODE

echo "pi-kit checks passed"
