# SPDX-License-Identifier: GPL-3.0-only
# Sourced by the build scripts after changing to the checkout root.
tool_dir=$PWD/.build-tools
if [[ -d $tool_dir/bin ]]; then export PATH="$tool_dir/bin:$PATH"; fi
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 24 ? 0 : 1)' 2>/dev/null; then
  echo 'Tasktria requires Node.js 24 or newer on PATH.' >&2
  exit 1
fi
if ! command -v pnpm >/dev/null; then
  echo 'Install pnpm 10.28.2 to build this checkout.' >&2
  exit 1
fi
if [[ ! -x node_modules/.bin/tsc ]]; then pnpm install --frozen-lockfile; fi
