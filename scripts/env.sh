# source this: project-local toolchain (does not modify global shell config)
_istyles_src="${BASH_SOURCE[0]:-$0}"; export ISTYLES_ROOT="$(cd "$(dirname "$_istyles_src")/.." && pwd)"
eval "$(fnm env --shell bash)"; fnm use --silent-if-unchanged "$(cat "$ISTYLES_ROOT/.node-version")" >/dev/null
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
export PGPASSWORD=istyles_dev_local

# Maestro: no telemetry
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
