#!/usr/bin/env bash
set -euo pipefail
export PYTHONDONTWRITEBYTECODE=1
desktop=$(cd "$(dirname "$0")/.." && pwd)
camp=$(cd "$desktop/../.." && pwd)
common=$(git -C "$camp" rev-parse --path-format=absolute --git-common-dir)
sources=${CAMP_PLUGIN_SOURCES:-$(dirname "$(dirname "$common")")}
source_dir="$sources/smore-linkedin"
target="$desktop/plugins/smore-linkedin"
if [ ! -d "$source_dir/gui" ] || [ ! -d "$sources/smore-plugin-template/scripts" ]; then
  echo "Set CAMP_PLUGIN_SOURCES to the directory containing smore-linkedin and smore-plugin-template for local staging builds." >&2
  exit 1
fi
if ! diff -qr "$source_dir/gui" "$target" >/dev/null && [ -n "$(git -C "$camp" status --porcelain --untracked-files=all -- packages/desktop/plugins/smore-linkedin)" ]; then
  echo "Review local changes in the bundled LinkedIn plugin before syncing." >&2
  exit 1
fi
CAMP_PLUGIN_SOURCES="$sources" bun "$desktop/scripts/check-plugins.ts"
bun --cwd "$source_dir" run sync-camp -- "$camp" "$sources/smore-plugin-template"
bun --cwd "$source_dir" test test/rules.test.ts -t 'Bundled LinkedIn waits for Camp|LinkedIn shows the current shared Camp workspace'
cd "$desktop/plugins/smore-openwork"
node --test account_restore.test.cjs camp_ollie_mcp.test.cjs camp_smore_mcp.test.cjs camp_plugin_teammates.test.cjs camp_p0_p1_fixes.test.cjs
