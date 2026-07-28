#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$repo_root"

node -e 'JSON.parse(require("node:fs").readFileSync("package.json", "utf8"))'
bash -n scripts/bootstrap.sh scripts/check.sh
node --test tests/*.test.ts

for required in \
  extensions/mld-orchestration.ts \
  extensions/mld-persistent-subagents/index.ts \
  extensions/mld-persistent-subagents/profiles.ts \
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

dry_run_dir=$(mktemp -d)
pack_json=""
trap 'rm -rf "$dry_run_dir"; [[ -z "${pack_json:-}" ]] || rm -f "$pack_json"' EXIT
dry_run_output=$(PI_CODING_AGENT_DIR="$dry_run_dir/agent" scripts/bootstrap.sh --dry-run)
if grep -Fq 'ln -s' <<<"$dry_run_output"; then
  echo "Bootstrap must not create AGENTS.md symlinks" >&2
  exit 1
fi

(
  migration_test_dir=$(mktemp -d)
  trap 'rm -rf "$migration_test_dir"' EXIT
  mkdir -p "$migration_test_dir/bin" "$migration_test_dir/agent"
  printf '#!/usr/bin/env bash\nexit 0\n' >"$migration_test_dir/bin/pi"
  chmod +x "$migration_test_dir/bin/pi"

  ln -s "$repo_root/bootstrap/AGENTS.md" "$migration_test_dir/agent/AGENTS.md"
  PATH="$migration_test_dir/bin:$PATH" PI_CODING_AGENT_DIR="$migration_test_dir/agent" \
    scripts/bootstrap.sh >/dev/null
  [[ ! -e "$migration_test_dir/agent/AGENTS.md" && ! -L "$migration_test_dir/agent/AGENTS.md" ]]

  printf 'user instructions\n' >"$migration_test_dir/agent/AGENTS.md"
  PATH="$migration_test_dir/bin:$PATH" PI_CODING_AGENT_DIR="$migration_test_dir/agent" \
    scripts/bootstrap.sh >/dev/null
  grep -qx 'user instructions' "$migration_test_dir/agent/AGENTS.md"

  rm "$migration_test_dir/agent/AGENTS.md"
  printf 'unrelated instructions\n' >"$migration_test_dir/unrelated-agents.md"
  ln -s "$migration_test_dir/unrelated-agents.md" "$migration_test_dir/agent/AGENTS.md"
  PATH="$migration_test_dir/bin:$PATH" PI_CODING_AGENT_DIR="$migration_test_dir/agent" \
    scripts/bootstrap.sh >/dev/null
  [[ "$(readlink "$migration_test_dir/agent/AGENTS.md")" = "$migration_test_dir/unrelated-agents.md" ]]
)

pack_json=$(mktemp)
npm pack --dry-run --json >"$pack_json"
node - "$pack_json" <<'NODE'
const fs = require("node:fs");
const report = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const files = new Set(report[0].files.map((entry) => entry.path));
for (const required of [
  "extensions/mld-orchestration.ts",
  "extensions/mld-persistent-subagents/index.ts",
  "extensions/mld-persistent-subagents/profiles.ts",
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
if (files.has("bootstrap/AGENTS.md")) {
  throw new Error("npm pack included removed bootstrap/AGENTS.md");
}
for (const file of files) {
  if (file.toLowerCase().includes("orca")) throw new Error(`npm pack included Orca resource ${file}`);
}
NODE

echo "pi-kit checks passed"
