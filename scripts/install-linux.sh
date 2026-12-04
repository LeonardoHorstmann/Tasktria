#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
set -eu
cd -- "$(dirname -- "$(realpath -- "$0")")/.."
source scripts/build-env.sh
pnpm run build
runtime=$(node -p 'process.execPath')
"$runtime" "$PWD/bin/tasktria" --version
install_dir=${TASKTRIA_BIN_DIR:-"$HOME/.local/bin"}
mkdir -p -- "$install_dir" "$tool_dir"
target="$install_dir/tasktria"
launcher="$tool_dir/tasktria-linux"
if [[ -e $target || -L $target ]]; then
  if [[ ! -L $target || $(readlink -- "$target") != "$launcher" ]]; then
    echo "An existing command occupies $target. Set TASKTRIA_BIN_DIR to choose another directory." >&2
    exit 1
  fi
fi
temporary=$(mktemp "$tool_dir/launcher.XXXXXXXX")
trap 'rm -f -- "$temporary"' EXIT
printf '#!/usr/bin/env bash\nexec %q %q "$@"\n' "$runtime" "$PWD/bin/tasktria" > "$temporary"
chmod 755 "$temporary"
mv -T -- "$temporary" "$launcher"
if [[ ! -L $target ]]; then ln -sT -- "$launcher" "$target"; fi
printf 'Installed %s\n' "$target"
case ":$PATH:" in
  *":$install_dir:"*) ;;
  *) printf 'Add this line to your shell startup file:\nexport PATH=%q:"$PATH"\n' "$install_dir" ;;
esac
