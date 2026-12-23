# iStyles — original Atelier app icon

The supplied icon uses the original Atelier hanger/S silhouette extracted from the initial logo board, not the later monogram variants. It is a full-bleed 1024 x 1024 opaque PNG so iOS can apply its own icon mask. The transparent PNG is a standalone ivory mark, for dark backgrounds; the reference image contains the original wordmark and rounded preview.

## Integration instructions for Claude Code

Inspect the existing Expo/React Native project and current app configuration. Copy `istyles-icon.png` into the existing mobile app asset directory (e.g. `assets/icon.png`) and configure the existing Expo app config to use it as the iOS and default app icon. Preserve all unrelated settings. For Android adaptive icons, use the supplied `istyles-adaptive-foreground.png` as the padded foreground and a solid olive background (`#3D481E`), following current Expo/Android requirements. Do not set the brand-reference image as an app icon. Avoid hardcoded rounded corners or white margins. Verify the resolved Expo configuration and rebuild development binaries to check the actual launcher icon. Do not redesign the UI.
