#!/usr/bin/env bash
# Tap the first on-screen element whose text matches the given (extended regex) label. Test helper.
set -euo pipefail
adb shell uiautomator dump /sdcard/ui.xml >/dev/null
b=$(adb shell cat /sdcard/ui.xml | grep -oE "text=\"$1\"[^>]*bounds=\"\[[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+\]\"" | head -1 | grep -oE 'bounds="[^"]+"' | grep -oE '[0-9]+' | tr '\n' ' ')
[ -z "$b" ] && { echo "not found: $1" >&2; exit 1; }
read -r x1 y1 x2 y2 <<<"$b"
adb shell input tap $(( (x1+x2)/2 )) $(( (y1+y2)/2 ))
