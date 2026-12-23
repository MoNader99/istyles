#!/bin/bash
# Mobile e2e with Maestro against the running local API + Metro. Usage: scripts/e2e-mobile.sh <device-udid-or-serial>
# Reads test accounts from .local/test-accounts.txt (never printed). Raw logs -> .local/maestro-*.log (may contain inputs).
set -euo pipefail
R="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; source "$R/scripts/env.sh" >/dev/null
DEV="${1:?device id}"; ACC="$R/.local/test-accounts.txt"
pw() { awk -v e="$1" '$1==e {print $2}' "$ACC"; }
rc=0
for spec in "founder@istyles.local:false:" "partner@istyles.local:false:Cream wool overshirt"; do
  email="${spec%%:*}"; rest="${spec#*:}"; empty="${rest%%:*}"; notmine="${rest#*:}"; tag="${DEV:0:8}-${email%%@*}"
  if [[ ! "$DEV" =~ ^[0-9A-F-]{36}$ ]]; then  # Android: reset app data, keep the emulator dev-server address
    adb -s "$DEV" shell pm clear com.istyles.dev >/dev/null
    adb -s "$DEV" shell "run-as com.istyles.dev sh -c 'mkdir -p shared_prefs && echo \"<?xml version=\\\"1.0\\\" encoding=\\\"utf-8\\\" standalone=\\\"yes\\\" ?><map><string name=\\\"debug_http_host\\\">10.0.2.2:8081</string></map>\" > shared_prefs/com.istyles.dev_preferences.xml'"
  fi
  if maestro --device "$DEV" test -e EMAIL="$email" -e PASSWORD="$(pw "$email")" -e EXPECT_EMPTY="$empty" -e NOT_MINE="$notmine" \
       "$R/tests/e2e/mobile/login-wardrobe.yaml" > "$R/.local/maestro-$tag.log" 2>&1; then
    echo "PASS $email (expect_empty=$empty)"
  else
    echo "FAIL $email (see .local/maestro-$tag.log)"; rc=1
  fi
done
reset_android() { [[ "$DEV" =~ ^[0-9A-F-]{36}$ ]] && return 0
  adb -s "$DEV" shell pm clear com.istyles.dev >/dev/null
  adb -s "$DEV" shell "run-as com.istyles.dev sh -c 'mkdir -p shared_prefs && echo \"<?xml version=\\\"1.0\\\" encoding=\\\"utf-8\\\" standalone=\\\"yes\\\" ?><map><string name=\\\"debug_http_host\\\">10.0.2.2:8081</string></map>\" > shared_prefs/com.istyles.dev_preferences.xml'"; }
for spec in import-link:partner@istyles.local tryon-mock:founder@istyles.local; do
  flow="${spec%%:*}"; email="${spec##*:}"; tag="${DEV:0:8}-$flow"; reset_android
  if maestro --device "$DEV" test -e EMAIL="$email" -e PASSWORD="$(pw "$email")" \
       "$R/tests/e2e/mobile/$flow.yaml" > "$R/.local/maestro-$tag.log" 2>&1; then echo "PASS $flow"; else echo "FAIL $flow (see .local/maestro-$tag.log)"; rc=1; fi
done
exit $rc
