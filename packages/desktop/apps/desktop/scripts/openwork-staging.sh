#!/usr/bin/env bash
# Start the local dev bundle with its own service, settings, and Google grant.
set -euo pipefail
umask 077
dist=$(cd "${1:?usage: openwork-staging.sh DIST [--review]}" && pwd -P)
app="$dist/S'more Camp Staging.app"
exe="$app/Contents/MacOS/OpenWork Dev"
resources="$app/Contents/Resources"
profile="$HOME/Library/Application Support/Smore Camp Staging"
client=${CAMP_GOOGLE_CLIENT_FILE:-"$HOME/.google-mcp/oauth-keys.json"}
unset CAMP_GOOGLE_REVIEW
case "${2:-}" in
  "") ;;
  --review)
    export CAMP_GOOGLE_REVIEW=1
    profile="$profile/Verification"
    ;;
  *) echo "Usage: openwork-staging.sh DIST [--review]" >&2; exit 1 ;;
esac

die() { echo "Camp Staging: $*" >&2; exit 1; }
[ -x "$exe" ] || die "Build the Mac dev channel first."
[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")" = com.makesmores.openwork.dev ] || die "Expected a dev bundle."
/usr/bin/codesign --verify --deep --strict "$app"
if /bin/ps -axo comm= | grep -Fx "$exe" >/dev/null; then
  echo "Camp Staging is already running."
  exit 0
fi

export CAMP_GOOGLE_CLIENT_FILE="$client"
unset CAMP_GOOGLE_BUNDLE_CLIENT_FILE OPENCODE_CONFIG OPENCODE_CONFIG_CONTENT
"$resources/openwork-bundled/openwork-google" check-client ||
  die "Set CAMP_GOOGLE_CLIENT_FILE to an owner-only desktop client file for the selected Google project."

mkdir -p "$profile"
cd "$profile"
export HOME="$profile" RUNE_DIRS_ROOT="$profile" SMORE_OPENWORK_MIGRATION_HOME="$profile"
export OPENCODE_CONFIG_DIR="$profile/.config/opencode" OPENCODE_DISABLE_AUTOUPDATE=1
export XDG_CONFIG_HOME="$profile/.config" XDG_DATA_HOME="$profile/.local/share"
export XDG_CACHE_HOME="$profile/.cache" XDG_STATE_HOME="$profile/.local/state"
if [ ! -f .port-set ]; then
  port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
  "$resources/opencode-cli" service set port "$port" >/dev/null
  printf '%s\n' "$port" >.port-set
fi

# LaunchServices keeps the preview alive after the launcher exits.
# Never put provider keys in open's arguments.
if [[ -n "${OPENROUTER_API_KEY:-}" ]]; then
  /usr/bin/nohup "$exe" </dev/null >/dev/null 2>&1 &
  exit 0
fi
args=()
for key in HOME RUNE_DIRS_ROOT SMORE_OPENWORK_MIGRATION_HOME OPENCODE_CONFIG_DIR OPENCODE_DISABLE_AUTOUPDATE XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME CAMP_GOOGLE_CLIENT_FILE CAMP_GOOGLE_REVIEW; do
  args+=(--env "$key=${!key:-}")
done
/usr/bin/open -n "${args[@]}" "$app"
