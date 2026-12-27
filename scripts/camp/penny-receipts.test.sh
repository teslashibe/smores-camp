#!/usr/bin/env bash
set -euo pipefail
root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
source="$root/packages/desktop/apps/desktop/google-camp"
mkdir -p "$root/packages/desktop/target"
fixture=$(mktemp -d "$root/packages/desktop/target/penny-receipts.XXXXXX")
trap 'rm -rf "$fixture"' EXIT
cp "$source"/*.go "$source/go.mod" "$source/go.sum" "$fixture/"
cp "$root/scripts/camp/google_access_test.go" "$fixture/access_test.go"
cp "$root/scripts/camp/penny_receipts_test.go" "$fixture/receipts_test.go"
cd "$fixture"
GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOCACHE="$root/packages/desktop/target/google-access-cache" "${CAMP_TEST_GO:-go}" test -race -mod=readonly -count=1 -v .
