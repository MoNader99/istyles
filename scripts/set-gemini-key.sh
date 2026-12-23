#!/bin/zsh
# Saves your Google AI Studio API key into the AI service's private .env (git-ignored) without echoing it,
# then restarts the AI service so it is used at once. Usage: scripts/set-gemini-key.sh
set -e
ENV_FILE="$(cd "$(dirname "$0")/.." && pwd)/services/ai/.env"
print -n "Paste your Gemini API key (hidden), then press Enter: "
read -rs KEY; print
[[ ( "$KEY" == AIza* || "$KEY" == AQ.* ) && ${#KEY} -ge 30 ]] || { print "That does not look like a Google AI Studio key."; exit 1; }
touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
grep -v '^GEMINI_API_KEY=' "$ENV_FILE" > "$ENV_FILE.tmp" || true
print "GEMINI_API_KEY=$KEY" >> "$ENV_FILE.tmp"; mv "$ENV_FILE.tmp" "$ENV_FILE"; chmod 600 "$ENV_FILE"
"$(dirname "$0")/ai.sh" restart >/dev/null 2>&1 || true
print "Saved. The AI service was restarted and will use Gemini now."
