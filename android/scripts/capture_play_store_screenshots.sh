#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUTPUT_DIR="${1:-$ROOT/play-store-assets}"
MODULE="${MODULE:-app}"
APPLICATION_ID="${APPLICATION_ID:-com.bismancatholic.cathedralknights}"
VERSION_CODE="${GITHUB_RUN_NUMBER:-1}"
ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
ANDROID_SDK_ROOT="$ANDROID_HOME"
ANDROID_CLI="${ANDROID_CLI:-android}"
REMOTE_SCREENSHOTS="/sdcard/Android/data/$APPLICATION_ID/files/play-store-screenshots"
SCREEN_NAMES=(01-home.png 02-calendar.png 03-messages.png 04-card.png)

export ANDROID_HOME ANDROID_SDK_ROOT

android_cli() {
    "$ANDROID_CLI" --no-metrics --sdk="$ANDROID_HOME" "$@"
}

prepare_output() {
    mkdir -p "$OUTPUT_DIR/phone" "$OUTPUT_DIR/foldable" "$OUTPUT_DIR/tablet-7-inch" "$OUTPUT_DIR/tablet-10-inch"
    python3 - "$OUTPUT_DIR" <<'PY'
from pathlib import Path
import sys

root = Path(sys.argv[1])
for category in ("phone", "foldable", "tablet-7-inch", "tablet-10-inch"):
    for path in (root / category).iterdir():
        if path.is_file() and path.suffix.lower() in {".png", ".jpg", ".jpeg"}:
            path.unlink()
PY
}

create_emulator() {
    local profile="$1"
    local devices
    devices="$(android_cli emulator list --long)"
    if ! grep -Fq "$profile" <<< "$devices"; then
        android_cli emulator create "$profile"
    fi
}

start_emulator() {
    local profile="$1"
    local devices
    create_emulator "$profile"
    devices="$(android_cli emulator list --long)"
    if ! awk -v profile="$profile" '$1 == profile && $0 ~ /Online/ { found = 1 } END { exit !found }' <<< "$devices"; then
        android_cli emulator start --headless "$profile"
    fi
    adb wait-for-device
    # A freshly booted emulator is still busy for a while after it reports it has started, and
    # "System UI isn't responding" can cover the app. Wait for the boot to finish, hide such
    # dialogs, and give System UI time to settle before the test opens the app.
    for _ in $(seq 1 60); do
        [[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" == "1" ]] && break
        sleep 2
    done
    adb shell settings put global hide_error_dialogs 1
    sleep 30
    adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS > /dev/null || true
    # It can also sit on its lock screen, which hides the app from the test.
    adb shell input keyevent KEYCODE_WAKEUP
    adb shell wm dismiss-keyguard
    adb shell settings put system screen_off_timeout 1800000
    adb shell settings put global window_animation_scale 0
    adb shell settings put global transition_animation_scale 0
    adb shell settings put global animator_duration_scale 0
    adb shell svc power stayon true
    adb shell svc wifi disable
    if adb shell pm list features | grep -q "android.hardware.telephony"; then
        adb shell svc data disable
    fi
}

run_capture_test() {
    local app_apk="$ROOT/$MODULE/build/outputs/apk/debug/$MODULE-debug.apk"
    local test_apk="$ROOT/$MODULE/build/outputs/apk/androidTest/debug/$MODULE-debug-androidTest.apk"
    local output

    adb install -r "$app_apk"
    adb install -r "$test_apk"
    adb shell am force-stop "$APPLICATION_ID"
    adb shell pm clear "$APPLICATION_ID"
    if ! output="$(adb shell am instrument -w "$APPLICATION_ID.test/androidx.test.runner.AndroidJUnitRunner" 2>&1)"; then
        printf '%s\n' "$output" >&2
        save_failure_details
        return 1
    fi
    printf '%s\n' "$output"
    if [[ "$output" != *"OK (1 test)"* || "$output" == *"FAILURES!!!"* ]]; then
        echo "Screenshot instrumentation test did not report success." >&2
        save_failure_details
        return 1
    fi
}

# What the emulator showed and logged when the test failed, kept with the run's assets so the cause can be seen.
save_failure_details() {
    local debug_dir="$OUTPUT_DIR/failure"
    mkdir -p "$debug_dir"
    adb exec-out screencap -p > "$debug_dir/screen.png" || true
    adb logcat -d > "$debug_dir/logcat.txt" || true
    adb shell dumpsys activity activities > "$debug_dir/activities.txt" || true
    echo "Saved the emulator's screen and log to $debug_dir." >&2
    # A short summary in the run's own log, readable without downloading the files.
    echo "Window in front:" >&2
    adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp" >&2 || true
    echo "Lock screen:" >&2
    adb shell dumpsys window | grep -E "isKeyguardShowing|mDreamingLockscreen|mShowingLockscreen" >&2 || true
    echo "App crashes:" >&2
    grep -E "FATAL EXCEPTION|AndroidRuntime" "$debug_dir/logcat.txt" | head -40 >&2 || true
    echo "Text on screen:" >&2
    adb shell uiautomator dump /sdcard/window.xml > /dev/null 2>&1 &&
        adb exec-out cat /sdcard/window.xml | grep -o 'text="[^"]*"' | grep -v 'text=""' | head -40 >&2 || true
}

pull_screenshot_set() {
    local destination="$1"
    mkdir -p "$destination"
    for name in "${SCREEN_NAMES[@]}"; do
        adb pull "$REMOTE_SCREENSHOTS/$name" "$destination/$name"
    done
}

stop_emulator() {
    android_cli emulator stop
}

prepare_output
(cd "$ROOT" && ./gradlew ":$MODULE:assembleDebug" ":$MODULE:assembleDebugAndroidTest" -PckVersionCode="$VERSION_CODE" --console=plain)

start_emulator medium_phone
adb shell wm size 1080x1920
adb shell wm density 420
adb shell wm user-rotation lock 0
run_capture_test
pull_screenshot_set "$OUTPUT_DIR/phone"
stop_emulator

start_emulator medium_tablet
adb shell wm size 1920x1080
adb shell wm density 240
adb shell wm user-rotation lock 1
run_capture_test
pull_screenshot_set "$OUTPUT_DIR/tablet-7-inch"

adb shell wm user-rotation lock 0
run_capture_test
pull_screenshot_set "$OUTPUT_DIR/tablet-10-inch"
stop_emulator

start_emulator foldable_1_1
adb emu unfold
sleep 3
run_capture_test
mkdir -p "$OUTPUT_DIR/foldable"
adb pull "$REMOTE_SCREENSHOTS/01-home.png" "$OUTPUT_DIR/foldable/01-home-1x1.png"
adb pull "$REMOTE_SCREENSHOTS/02-calendar.png" "$OUTPUT_DIR/foldable/02-calendar-1x1.png"
stop_emulator

start_emulator foldable_4_3
adb emu unfold
adb shell wm user-rotation lock 0
sleep 3
run_capture_test
adb pull "$REMOTE_SCREENSHOTS/03-messages.png" "$OUTPUT_DIR/foldable/03-messages-4x3.png"

adb shell settings put system fold_lock_behavior_setting stay_awake_on_fold_key
adb emu fold
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
sleep 3
run_capture_test
adb pull "$REMOTE_SCREENSHOTS/04-card.png" "$OUTPUT_DIR/foldable/04-card-10x16.png"
stop_emulator
