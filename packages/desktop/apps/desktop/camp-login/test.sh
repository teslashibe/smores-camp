#!/usr/bin/env bash
set -euo pipefail
identity=${1:?Pass the staging signing identity}
dir=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d "${TMPDIR:?}/camp-login.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
app="$tmp/Probe.app"
mkdir -p "$app/Contents/MacOS"
cat > "$app/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.makesmores.openwork.dev.login-test</string>
<key>CFBundleExecutable</key><string>Probe</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
PLIST
for stage in 1 2; do
  bash "$dir/package.sh" "$app" "$identity" "$(uname -m)" test
  xcrun clang -fobjc-arc -O2 -mmacosx-version-min=13.0 -framework Foundation -framework Security \
    -DCAMP_LOGIN_TEST -DPROBE_STAGE=$stage "$dir/client.m" "$dir/probe.m" -o "$app/Contents/MacOS/Probe"
  codesign --force --sign "$identity" "$app"
  codesign --verify --deep --strict "$app"
  "$app/Contents/MacOS/Probe"
  echo "Signed login probe stage $stage passed"
done
