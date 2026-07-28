#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$repo_root"

node -e 'JSON.parse(require("node:fs").readFileSync("package.json", "utf8"))'
bash -n scripts/bootstrap.sh scripts/check.sh
node --test tests/*.test.ts

for required in \
  extensions/persistent-subagents/index.ts \
  extensions/persistent-subagents/profiles.ts \
  extensions/persistent-subagents/agents/explorer.md \
  extensions/persistent-subagents/agents/reviewer.md \
  extensions/persistent-subagents/agents/verifier.md \
  extensions/persistent-subagents/agents/worker.md \
  extensions/status-line.ts \
  extensions/subagent-monitor.ts \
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
PI_CODING_AGENT_DIR="$dry_run_dir/agent" scripts/bootstrap.sh --dry-run >/dev/null

(
  force_test_dir=$(mktemp -d)
  trap 'rm -rf "$force_test_dir"' EXIT
  mkdir -p "$force_test_dir/bin" "$force_test_dir/agent"
  printf '#!/usr/bin/env bash\nexit 0\n' >"$force_test_dir/bin/pi"
  chmod +x "$force_test_dir/bin/pi"

  printf 'original one\n' >"$force_test_dir/agent/AGENTS.md"
  PATH="$force_test_dir/bin:$PATH" PI_CODING_AGENT_DIR="$force_test_dir/agent" \
    scripts/bootstrap.sh --force >/dev/null
  rm "$force_test_dir/agent/AGENTS.md"
  printf 'original two\n' >"$force_test_dir/agent/AGENTS.md"
  PATH="$force_test_dir/bin:$PATH" PI_CODING_AGENT_DIR="$force_test_dir/agent" \
    scripts/bootstrap.sh --force >/dev/null

  backup_count=$(find "$force_test_dir/agent" -maxdepth 1 -type d -name 'pi-kit-backup.*' | wc -l | tr -d ' ')
  [[ "$backup_count" = 2 ]]
  grep -Rqx 'original one' "$force_test_dir"/agent/pi-kit-backup.*/AGENTS.md
  grep -Rqx 'original two' "$force_test_dir"/agent/pi-kit-backup.*/AGENTS.md
)

pack_json=$(mktemp)
npm pack --dry-run --json >"$pack_json"
node - "$pack_json" <<'NODE'
const fs = require("node:fs");
const report = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const files = new Set(report[0].files.map((entry) => entry.path));
for (const required of [
  "extensions/persistent-subagents/index.ts",
  "extensions/persistent-subagents/profiles.ts",
  "extensions/persistent-subagents/agents/explorer.md",
  "extensions/persistent-subagents/agents/reviewer.md",
  "extensions/persistent-subagents/agents/verifier.md",
  "extensions/persistent-subagents/agents/worker.md",
  "extensions/status-line.ts",
  "extensions/subagent-monitor.ts",
  "skills/orchestrate/SKILL.md",
]) {
  if (!files.has(required)) throw new Error(`npm pack omitted ${required}`);
}
for (const file of files) {
  if (file.toLowerCase().includes("orca")) throw new Error(`npm pack included Orca resource ${file}`);
}
NODE

echo "pi-kit checks passed"
