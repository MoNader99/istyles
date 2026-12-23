# Running on devices and emulators

Always run `source scripts/env.sh` first.

## Android emulator (verified: phone pixel_8 and tablet pixel_tablet, API 36)
- `scripts/dev-android.sh`: starts Postgres, the API and Metro, points the app at `10.0.2.2:8081`, and launches it.
- Why 10.0.2.2: `adb reverse` did not forward in this environment. The emulator reaches the Mac's loopback
  through 10.0.2.2. Metro runs with `--localhost` plus `REACT_NATIVE_PACKAGER_HOSTNAME=10.0.2.2`, so it is still
  bound to 127.0.0.1 only. The app's Android default API URL is `http://10.0.2.2:3000`.
- Run one emulator at a time (16 GB RAM).

## iOS simulator (verified: iPhone 17 and iPad Pro 11-inch (M5), iOS 26.5, Xcode 27.3)
- Build and install: `cd apps/mobile && CI=1 npx expo run:ios --no-bundler -d "iPhone 17"`. For iPad, run
  `xcrun simctl install <ipad-udid> <DerivedData .app>`, because it is the same universal build.
- Metro: `npx expo start --port 8081 --localhost` (loopback only). The API is `http://localhost:3000`, because the simulator shares the Mac's loopback.
- Xcode 27 has no Simulator.app. Simulator windows live in **DeviceHub** (`/Applications/Xcode.app/Contents/Applications/DeviceHub.app`).
  Pick the device in its sidebar. `simctl boot` alone runs headless.
- iOS offers "Save Password?" after sign-in. This is expected OS behaviour; the e2e flow cold-restarts the app to clear it.

## Physical devices (not yet tested)
- Android over USB: `adb reverse tcp:8081 tcp:8081 && adb reverse tcp:3000 tcp:3000`, then set `EXPO_PUBLIC_API_URL=http://localhost:3000`.
- iPhone on Wi-Fi: this exposes the API on the LAN. Set `HOST=0.0.0.0` in apps/api/.env and
  `EXPO_PUBLIC_API_URL=http://<mac-lan-ip>:3000`. Only do this on a trusted home network, and change it back afterwards.

## One Metro for both platforms
`REACT_NATIVE_PACKAGER_HOSTNAME=10.0.2.2 npx expo start --port 8081 --localhost` serves the Android emulator (10.0.2.2)
and the iOS simulator (localhost) at once, while Metro stays bound to 127.0.0.1.
`scripts/e2e-mobile.sh <id>` takes a simulator UDID or an adb serial. On Android it clears app data itself, so the
dev-server address survives.
