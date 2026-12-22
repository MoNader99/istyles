#!/usr/bin/env bash
# Start API + Metro (both loopback-only) and launch the app on the running Android emulator.
set -euo pipefail
source "$(cd "$(dirname "$0")" && pwd)/env.sh"; R="$ISTYLES_ROOT"
bash "$R/scripts/db.sh" start >/dev/null
curl -sf localhost:3000/health >/dev/null || (cd "$R/apps/api" && nohup node --env-file=.env dist/src/main.js > "$R/.local/api.log" 2>&1 & echo $! > "$R/.local/api.pid")
curl -sf localhost:8081/status >/dev/null || (cd "$R/apps/mobile" && REACT_NATIVE_PACKAGER_HOSTNAME=10.0.2.2 nohup npx expo start --port 8081 --localhost > "$R/.local/metro.log" 2>&1 & echo $! > "$R/.local/metro.pid")
for i in $(seq 60); do curl -sf localhost:8081/status >/dev/null && curl -sf localhost:3000/health >/dev/null && break; sleep 1; done
adb shell "run-as com.istyles.dev sh -c 'mkdir -p shared_prefs && echo \"<?xml version=\\\"1.0\\\" encoding=\\\"utf-8\\\" standalone=\\\"yes\\\" ?><map><string name=\\\"debug_http_host\\\">10.0.2.2:8081</string></map>\" > shared_prefs/com.istyles.dev_preferences.xml'"
adb shell am force-stop com.istyles.dev; adb shell am start -n com.istyles.dev/.MainActivity >/dev/null
echo "API :3000, Metro :8081 (loopback only). App launched."
