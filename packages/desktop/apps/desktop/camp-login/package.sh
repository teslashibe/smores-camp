#!/usr/bin/env bash
set -euo pipefail
app=${1:?}
identity=${2:?}
arch=${3:?}
dir=$(cd "$(dirname "$0")" && pwd)
id=com.makesmores.openwork.dev.login
flags=()
if [ "${4:-}" = test ]; then
  id=com.makesmores.openwork.dev.login-test.login
  flags=(-DCAMP_LOGIN_TEST)
fi
service="$app/Contents/XPCServices/$id.xpc"
mkdir -p "$service/Contents/MacOS"
cat > "$service/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$id</string>
<key>CFBundleExecutable</key><string>CampLogin</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundlePackageType</key><string>XPC!</string>
<key>XPCService</key><dict>
<key>ServiceType</key><string>Application</string>
<key>JoinExistingSession</key><true/>
</dict>
</dict></plist>
PLIST
xcrun clang -arch "$arch" -mmacosx-version-min=13.0 -fobjc-arc -O2 -framework Foundation -framework Security \
  ${flags[@]+"${flags[@]}"} "$dir/service.m" -o "$service/Contents/MacOS/CampLogin"
codesign --force --options runtime --sign "$identity" "$service"
codesign --verify --strict "$service"
