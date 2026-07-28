#!/usr/bin/env bash
set -euo pipefail

repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
agent_dir=${PI_CODING_AGENT_DIR:-"$HOME/.pi/agent"}
dry_run=false

usage() {
  cat <<'EOF'
Usage: scripts/bootstrap.sh [--dry-run]

  --dry-run  Print the operations without changing the filesystem or Pi settings.
EOF
}

while (($#)); do
  case "$1" in
    --dry-run) dry_run=true ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

run() {
  if $dry_run; then
    printf '+ '
    printf '%q ' "$@"
    printf '\n'
  else
    "$@"
  fi
}

if ! command -v pi >/dev/null 2>&1; then
  echo "pi is not available on PATH" >&2
  exit 1
fi

run mkdir -p "$agent_dir" "$agent_dir/agents"
run pi install "$repo_root"

while IFS= read -r package; do
  [[ -z "$package" || "$package" == \#* ]] && continue
  run pi install "$package"
done < "$repo_root/bootstrap/packages.txt"

legacy_agents="$repo_root/bootstrap/AGENTS.md"
target_agents="$agent_dir/AGENTS.md"

if [[ -L "$target_agents" && "$(readlink "$target_agents")" == "$legacy_agents" ]]; then
  run rm "$target_agents"
  echo "Removed the legacy pi-kit AGENTS.md symlink"
elif [[ -e "$target_agents" || -L "$target_agents" ]]; then
  echo "$target_agents left unchanged; pi-kit no longer manages it"
fi

if [[ ! -e "$agent_dir/subagents.json" ]]; then
  echo "Create $agent_dir/subagents.json from:"
  echo "  $repo_root/bootstrap/subagents.json.example"
fi

echo "Bootstrap complete. Restart Pi or run /reload in an existing interactive session."
