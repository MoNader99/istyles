#!/bin/bash
# Mobile e2e with Maestro against the running local API + Metro. Usage: scripts/e2e-mobile.sh <device-udid-or-serial>
# Reads test accounts from .local/test-accounts.txt (never printed). Raw logs -> .local/maestro-*.log (may contain inputs).
set -euo pipefail
R="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; source "$R/scripts/env.sh" >/dev/null
DEV="${1:?device id}"; ACC="$R/.local/test-accounts.txt"
pw() { awk -v e="$1" '$1==e {print $2}' "$ACC"; }
rc=0
for spec in "founder@istyles.local:false" "partner@istyles.local:true"; do
  email="${spec%%:*}"; empty="${spec##*:}"; tag="${DEV:0:8}-${email%%@*}"
  if maestro --device "$DEV" test -e EMAIL="$email" -e PASSWORD="$(pw "$email")" -e EXPECT_EMPTY="$empty" \
       "$R/tests/e2e/mobile/login-wardrobe.yaml" > "$R/.local/maestro-$tag.log" 2>&1; then
    echo "PASS $email (expect_empty=$empty)"
  else
    echo "FAIL $email (see .local/maestro-$tag.log)"; rc=1
  fi
done
exit $rc
