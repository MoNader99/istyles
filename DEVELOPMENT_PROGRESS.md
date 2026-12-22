# Development progress (resume here)

## Environment (2026-12-22)
- MacBook Pro Mac17,2, M5 10c, 16 GB, macOS 26.7.3, 136 GB free at start.
- Old Swift project archived: ~/Archive/IStyle-swift-20261222 (+ verified .tar.gz + sha256). Not reused. Do not delete without approval.
- Postgres 17.7 isolated: .local/pgdata, 127.0.0.1:54329, user istyles, dbs istyles / istyles_test.

## Done
## In progress
- Toolchain install: openjdk@17, watchman, uv, cocoapods, android-studio, pnpm.
## Blockers
- Xcode: needs founder App Store install (Apple ID). iOS sim builds blocked until then.
## Decisions
- Native Homebrew Postgres 17 binaries + separate data dir instead of Docker (saves RAM); Docker Compose file kept for VPS stage.
