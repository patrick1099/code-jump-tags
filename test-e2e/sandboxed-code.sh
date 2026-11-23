#!/bin/bash
# @vscode/test-electron adds sandbox-disabling flags by default. For Linux
# acceptance use this wrapper and an explicit official VS Code executable.
set -eu
: "${CJT_VSCODE_BINARY:?Set CJT_VSCODE_BINARY to the official VS Code executable}"
case "$CJT_VSCODE_BINARY" in /*) ;; *) echo 'CJT_VSCODE_BINARY must be absolute' >&2; exit 2;; esac
[ -x "$CJT_VSCODE_BINARY" ] || { echo 'VS Code executable is missing' >&2; exit 2; }
args=()
for arg in "$@"; do
  case "$arg" in
    --no-sandbox|--no-sandbox=*|--disable-gpu-sandbox|--disable-gpu-sandbox=*|--disable-workspace-trust|--disable-workspace-trust=*)
      printf 'Omitted unsafe runner default: %s\n' "$arg" >&2 ;;
    *) args+=("$arg");;
  esac
done
exec "$CJT_VSCODE_BINARY" "${args[@]}"
