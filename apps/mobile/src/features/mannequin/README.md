# Mannequin (hidden)

Hidden from the app on 2026-12-25: the founder found it still did not look good enough. Nothing in the app imports
this folder, so none of it is in the build. The 3D viewer (`packages/mannequin`) and its API (`/v1/me/mannequin`,
`/v1/assets/{id}/fit`, `?cutout=1`, front views) are kept as they were.

- `mannequin-view.tsx`: the viewer page in a WebView.
- `use-mannequin.ts`: the user's body and the worn pieces.
- `editor.tsx`: the body editor (it was the `/mannequin` screen).
- `service.ts`: its API calls.

To bring it back, the wiring (the Fitting room's Mannequin view, Today's "Wear it", the `/mannequin` screen) is in
commit e9e3c35.
