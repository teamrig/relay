# Read by pre-commit and commit-msg, not a hook itself.
#
# teamrig_tool <hook> <tool> <arguments>: runs teamrig's own tools/<tool>/cli.ts, the gate CI runs, and returns how it
# ended. The relay keeps no copy that could drift, so the tool comes from a teamrig checkout beside this clone's main
# folder (every worktree of the clone finds the same one). Without one it says so and passes: CI still runs the gate.
teamrig_tool() {
  hook=$1
  tool=$2
  shift 2
  common=$(git rev-parse --path-format=absolute --git-common-dir) || return 1
  teamrig=$(dirname "$(dirname "$common")")/teamrig
  if [ -f "$teamrig/tools/$tool/cli.ts" ]; then
    node "$teamrig/tools/$tool/cli.ts" "$@"
  else
    echo "$hook: no teamrig checkout beside this clone, so the $tool check is skipped here; CI runs it" >&2
  fi
}
