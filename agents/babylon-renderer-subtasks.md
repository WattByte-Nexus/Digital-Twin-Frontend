# Babylon viewport foundation

Date: 2026-11-06
Branch: `codex/twin-world-rendering`

## Scope approved by the user

Replace the digital twin renderer with Babylon and camera controls first. Do not stream assets yet. This milestone contains the viewport, orbit/pan/zoom, plan/3D modes, north reset, focus, resizing, theme, and lifecycle. Keep the existing React UI and API workflows. Asset meshes, terrain/imagery/reference tiles, LiDAR/raster loading, physical interactions, and simulation overlays are outside this milestone.

## Architecture

- Put the product-specific Babylon implementation in `apps/geolibre-desktop/src/product-modes/digital-twin/scene/`.
- `TwinScene` owns one canvas, engine, scene and camera, with a neutral reference ground/grid for navigation. It makes no asset, tile, weather, or simulation requests.
- A small explicit `TwinSceneController` exposes camera and lifecycle actions. Do not emulate MapLibre or add a second selectable renderer.
- Preserve geographic camera focus through an explicit local coordinate frame. A reference plane is navigation context, not surveyed terrain.
- Keep API clients, administration, asset tables, scenario forms, run history and charts. Remove their direct map rendering operations. Scene-based ignition placement and result overlays are unavailable in this milestone; retain usable non-scene controls and clearly disable unavailable scene actions rather than inventing data or using no-op compatibility methods.
- Keep semantic UI tokens, light/dark support, keyboard controls, reduced motion, visible focus and responsive layout. Hide data-layer controls that have no scene implementation yet; retain their reusable component source for subsequent work.
- Remove obsolete twin-only rendering paths and tests that solely enforce them after integration. Shared GIS map rendering remains in use elsewhere and is retained.

## Task cards

### T1 — Babylon scene and camera (subagent)
Own `scene/` except parent-owned `types.ts`, and `tests/twin-scene-*.test.ts`. Implement the Babylon React viewport and tested controller against the shared contract. Support orbit, pan, wheel/button zoom, plan/3D, north reset, geographic focus, resize, activation/deactivation, disposal, light/dark token-based presentation and WebGL failure reporting. Use Babylon APIs and established installed geographic math where useful. No network or domain assets. Do not edit manifests/lockfiles. Return files, checks, and limitations.

### T2 — Workspace integration (subagent)
Own `ui/DigitalTwinMapWorkspace.tsx`, `ui/PersistentDigitalTwinMapHost.tsx` (rename allowed), `ui/use-digital-twin-asset-interaction.ts`, and `tests/twin-workspace-*.test.ts`. Replace the active MapLibre/deck path with TwinScene. Remove viewport-driven asset/point-cloud/raster loading and unavailable display controls. Retain navigation, access checks, existing forms/panels, weather API UI, persistent viewport hosting, camera buttons, theme and region focus. Coordinate scene controller refs with T3. No edits to scene implementation/shared types or child views. Return checks and integration notes.

### T3 — Scenario/run view integration (subagent)
Own `ui/views/` and `ui/run-map-focus.ts`, `ui/run-playback-map.ts`, related focused scenario/run tests. Remove MapLibre imports/controller types from these views; use `TwinSceneController` for focus/resize. Preserve scenario/run API lifecycle, form validation, idempotency, charts and timeline. No scene ignition markers or result overlays in this milestone. Provide explicit numeric ignition coordinate entry with existing shadcn controls if needed to keep creation usable; remove obsolete click/marker behavior. Parent/workspace uses `sceneControllerRef: RefObject<TwinSceneController | null>` and `sceneSlot` consistently. Return changed files/checks.

### T4 — Parent integration, review and QA
Own plan, shared `scene/types.ts`, manifests/lockfile, dependency installation, legacy renderer cleanup, stories, e2e and tests outside agent ownership. Integrate and review all work. Run focused tests, typecheck, lint, build, and browser checks for actual canvas/camera rendering and preserved UI. Verify no asset/tiles requests from viewport startup. Inspect theme and responsive behavior. Commit only validated coherent changes; do not push or deploy.

## Sequence

Contract and dependency setup → T1/T2/T3 in parallel → integration → code review → tests/type/lint/build → browser QA/visual review → checkpoint.

## Acceptance

1. Digital twin viewport is Babylon; no MapLibre/deck instance exists in its active rendering path.
2. Orbit, pan, zoom, plan/3D, north reset, focus, resize, and persistent host lifecycle work.
3. Viewport startup makes no asset, point-cloud, raster or tile requests.
4. Existing API/UI screens remain usable; unavailable scene-dependent actions are explicit and not silently ignored.
5. Theme, keyboard focus and reduced-motion work; all engine resources/listeners are released.
6. Relevant checks pass and browser rendering is inspected; external service limitations are reported separately.

## Status

User narrowed scope before dispatch. The broader terrain/asset plan is superseded by this viewport-only milestone.

Completed T1–T4 on `codex/twin-world-rendering`, based on `origin/develop`. Three implementation subagents completed their separate scopes; integration review caught and fixed polar coordinate handling, and real WebGL visual inspection caught and fixed reference-grid depth precision. No asset streaming was introduced. Retired twin-only MapLibre/deck paths were removed; shared GIS rendering remains for the expert workspace. Network geometry was retained independently in `digital-twin-network.ts`.

### Validation

- TypeScript project build and ESLint for every changed TypeScript file passed.
- Production desktop build passed. The optional JupyterLite prebuild could not download Python dependencies in the sandbox; the frontend build itself completed.
- Full `test:frontend`: 3,524 passed, one skipped, zero failures. On macOS, use the installed GNU date via `PATH="/opt/homebrew/opt/coreutils/libexec/gnubin:$PATH"`; the Linux packaging test requires GNU `date -d`.
- Five Chromium tests passed against the production build: camera keyboard/mouse controls, plan/3D, resize, theme, persistent scene reuse, zero asset/geographic-layer requests, scenario save/retry/run/cancel, direct run recovery, denied access, and unsaved-change navigation.
- Light/dark screenshots inspected at `/tmp/babylon-viewport-light.png` and `/tmp/babylon-viewport-dark.png`.
- All three recorded AgentQ tasks were marked complete. No push or deployment performed.

### Deliberate limits

The scene contains a navigation grid only. No assets, imagery, terrain, LiDAR, raster or simulation result overlays are rendered. Ignition entry remains available through coordinates. The camera uses a local navigation projection, not an engineering terrain model. Physical object interaction belongs to a later layer of work.
