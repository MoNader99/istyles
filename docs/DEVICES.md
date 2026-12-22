# Running on devices and emulators

Always run `source scripts/env.sh` first.

## Android emulator (verified: phone pixel_8 and tablet pixel_tablet, API 36)
- `scripts/dev-android.sh`: starts Postgres, the API and Metro, points the app at `10.0.2.2:8081`, and launches it.
- Why 10.0.2.2: `adb reverse` did not forward in this environment. The emulator reaches the Mac's loopback
  through 10.0.2.2. Metro runs with `--localhost` plus `REACT_NATIVE_PACKAGER_HOSTNAME=10.0.2.2`, so it is still
  bound to 127.0.0.1 only. The app's Android default API URL is `http://10.0.2.2:3000`.
- Run one emulator at a time (16 GB RAM).

## iOS simulator (iPhone and iPad)
- Requires Xcode (installed), the accepted licence (`sudo xcodebuild -license accept`, founder action),
  and an iOS simulator runtime (Xcode > Settings > Components).
- The app uses `http://localhost:3000` on iOS, because the simulator shares the Mac's loopback.

## Physical devices (not yet tested)
- Android over USB: `adb reverse tcp:8081 tcp:8081 && adb reverse tcp:3000 tcp:3000`, then set `EXPO_PUBLIC_API_URL=http://localhost:3000`.
- iPhone on Wi-Fi: this exposes the API on the LAN. Set `HOST=0.0.0.0` in apps/api/.env and
  `EXPO_PUBLIC_API_URL=http://<mac-lan-ip>:3000`. Only do this on a trusted home network, and change it back afterwards.
