#!/bin/zsh
# Screenshots of every main screen in each configuration, saved as hig-screenshots/<screen>/<config>.png
# at the repository root, plus the UI tests' checks (key controls on screen and reachable).
#
#   ios/scripts/hig-screenshots.sh [output folder]
#
# Configurations: light, light-contrast (Light + Increase Contrast), dark, dark-contrast, and in Dark:
# ax5 (largest accessibility size), rtl (right-to-left pseudolanguage), bold (Bold Text); and switch
# (the appearance changing while the app is open).
# The app follows the system appearance, so each run sets the simulator's.
set -euo pipefail
setopt null_glob
cd "$(dirname "$0")/.."
OUT="${1:-$(cd .. && pwd)/hig-screenshots}"
NAME="Vaani HIG iPhone 16 Pro"
TYPE="com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro"
RUNTIME=$(xcrun simctl list runtimes -j | python3 -c "import sys,json; r=[x for x in json.load(sys.stdin)['runtimes'] if x['platform']=='iOS' and x['isAvailable']]; print(sorted(r,key=lambda x:x['version'])[-1]['identifier'])")
UDID=$(xcrun simctl list devices -j | python3 -c "import sys,json; d=json.load(sys.stdin)['devices']; print(next((x['udid'] for v in d.values() for x in v if x['name']=='$NAME'), ''))")
[[ -z "$UDID" ]] && UDID=$(xcrun simctl create "$NAME" "$TYPE" "$RUNTIME")
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl ui "$UDID" appearance dark
xcrun simctl ui "$UDID" content_size large
mkdir -p "$OUT"

DERIVED="$(cd .. && pwd)/.build/hig-tests"
xcodebuild -project Vaani.xcodeproj -scheme Vaani -destination "id=$UDID" -derivedDataPath "$DERIVED" build-for-testing -quiet

run() { # config test
  xcrun simctl ui "$UDID" appearance "$([[ $1 == light* ]] && echo light || echo dark)"
  xcrun simctl ui "$UDID" increase_contrast "$([[ $1 == *contrast ]] && echo enabled || echo disabled)"
  TEST_RUNNER_SHOT_DIR="$OUT" TEST_RUNNER_SHOT_CONFIG="$1" xcodebuild -project Vaani.xcodeproj -scheme Vaani \
    -destination "id=$UDID" -derivedDataPath "$DERIVED" test-without-building \
    -test-timeouts-enabled YES -maximum-test-execution-time-allowance 600 \
    -only-testing:"VaaniUITests/MainScreensTests/$2" -resultBundlePath "$DERIVED/result-$1.xcresult" 2>&1 \
    | grep -E "error:|failed|passed|Test Suite .* (passed|failed)|XCTAssert" || true
}
# CONFIGS="light dark" runs only those.
for config in ${=CONFIGS:-light light-contrast dark dark-contrast ax5 rtl bold switch}; do
  rm -rf "$DERIVED/result-$config.xcresult"
  case $config in
    ax5) run ax5 testMainScreensAX5 ;;
    switch) run switch testAppearanceChangesWhileOpen ;;
    *) run "$config" testConfiguredScreenshots ;;
  esac
done
xcrun simctl ui "$UDID" increase_contrast disabled
xcrun simctl ui "$UDID" appearance dark
xcrun simctl shutdown "$UDID"
echo "Screenshots in $OUT"
