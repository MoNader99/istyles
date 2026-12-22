# source this: project-local toolchain (does not modify global shell config)
eval "$(fnm env --shell bash)"; fnm use --silent-if-unchanged "$(cat "$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)/.node-version")" >/dev/null
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
export PGPASSWORD=istyles_dev_local
