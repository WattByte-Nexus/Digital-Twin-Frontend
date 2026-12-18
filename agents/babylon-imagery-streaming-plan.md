# Babylon satellite imagery streaming

Date: 2026-11-06
Branch: `codex/twin-world-rendering`

## Goal and scope

Stream geographically aligned satellite imagery into the existing Babylon viewport. A user can open a real region, orbit, pan, zoom, use plan view, and see imagery load and refine without an Engine-provided asset dataset. Preserve the React application, native API workflows, development login bypass, and persistent camera host.

This implements the first stage agreed in the conversation: imagery on flat geographic ground. Terrain elevation, buildings, poles, conductors, vegetation, LiDAR, simulation overlays, street labels and physical interactions are excluded. Flat imagery must be described as flat ground, never surveyed terrain. The second stage will add elevation to this same tile/coordinate pipeline; no disposable renderer or parallel MapLibre path is introduced.

## Current implementation and evidence

- `scene/TwinScene.tsx` owns Babylon Engine/Scene lifecycle; `camera.ts` owns ArcRotateCamera and a regional azimuthal-equidistant navigation frame; `reference-grid.ts` supplies a neutral reference surface.
- `TwinSceneController` connects UI camera actions to Babylon. Persistent hosting pauses hidden scenes and resumes them after route changes.
- `@geolibre/core` already resolves public Mapbox credentials and builds the HTTPS `mapbox.satellite` XYZ template. Runtime environment changes emit `geolibre:runtime-env-change`.
- Existing imagery used Mapbox satellite, 256px XYZ, max zoom 22. Existing terrain used Mapterhorn Terrarium; that terrain source is not part of this change.
- The dev server opens a local viewport even when the Engine is offline. An offline viewport needs an explicit geographic starting location, not an implicit origin in the ocean. Use the existing Golden-area starting location from the retired map as a clearly documented development/default viewing location, not a fabricated region or asset.
- Code graph tools are unavailable in this session; direct source/type inspection is used.

## Reuse decision

Use Babylon meshes, textures, materials, observables, and camera matrices. Promote the already installed `@mapbox/tilebelt` package to a direct dependency for XYZ conversion, tile bounds and parent relationships. Use browser fetch/AbortController and HTTP caching.

Evaluated deck.gl `_Tileset2D`: it supplies caching and scheduling but its selection/refinement contract is tied to deck Viewport and Tile2DHeader. Adapting a Babylon frustum would require a surrogate deck viewport and a second lifecycle model. A small bounded Babylon-specific loader is simpler here; no generic cache/framework will be built. Evaluated NASA 3D Tiles integration from current Babylon docs: useful for later 3D Tiles data, but these raster XYZ sources are not 3D Tiles. Do not add it for imagery.

Sources checked through Context7: Babylon custom meshes/textures/geospatial documentation and deck.gl Tileset2D APIs; installed package types checked before selecting APIs.

## Architecture and data flow

`runtime Mapbox configuration → ImagerySource → TwinScene → camera footprint/XYZ selection → bounded fetch/decode/cache → Babylon textured tile meshes`

`camera focus → geographic frame change → mesh coordinates rebuilt from tile geographic bounds`

`tile lifecycle status → React status/attribution surface`

The source and status contracts live in `scene/imagery/types.ts`. Tile selection and mesh geometry are isolated from fetch/cache orchestration. The rendering layer is isolated from workspace/provider configuration. The camera frame is the single geographic transform for the scene; tile placement must use it, not a separate approximate pixel-to-world transform.

### Coordinates and tile selection

- Preserve WGS84 geographic identities independently of GPU positions. Expose the camera's current frame to scene internals; React UI does not receive Babylon objects.
- Keep a stable frame during ordinary orbit/pan. Explicit geographic focus or panning more than 100 km from the origin rebases the frame while preserving the geographic center and camera pose; invalidate/rebuild mesh positions when that happens, while retaining reusable tile content where appropriate.
- Ground is y=0 for imagery. Subdivide tile geometry in Web Mercator sample space before geographic projection so UVs align with raster pixels and adjacent tile edges agree.
- Respect XYZ north-to-south row order, longitude wrap, antimeridian adjacency, finite bounds, and Web Mercator coverage (approximately ±85.0511°). Polar camera navigation remains valid; imagery outside coverage is explicitly unavailable, not stretched to a pole.
- Derive visible ground coverage from the actual Babylon camera, including orthographic plan view, bearing, tilt and aspect ratio. Bound distant horizon coverage; do not request an unbounded region when rays approach parallel to the ground.
- Choose detail from projected ground resolution and source limits. Bound the selected tile set (target at most 64 primary tiles); coarsen when needed. Prioritize the camera target/visible center. Avoid rebuilding selection for unchanged camera state.

### Streaming and rendering

- At most 6 concurrent fetch/decode operations. A hard bounded resident tile cache (target 128 256px images, with a documented memory estimate) owns meshes, materials, textures and any blob URLs.
- Abort requests that no longer serve current selection; dispose late results after cancellation/source replacement/unmount. Pause loading when the scene is hidden/parked.
- Retain loaded covering parent tiles while finer tiles load; prefer current detail once ready. This is progressive imagery refinement, not a legacy renderer fallback. Keep replacement bounded and avoid z-fighting between detail levels.
- No per-frame network requests, unbounded retries, repeated duplicate fetches, or credential-bearing errors/logs. Failed tiles get bounded retry behavior, with explicit retry or a new source lifecycle able to recover.
- Handle HTTP failures, malformed images, missing configuration and unsupported latitude without crashing the canvas. Authentication/source-wide failures must not flood requests. Browser cache semantics remain intact; do not introduce offline downloads or persistent storage.
- Materials show imagery independently of UI theme. Ground/grid must not cover loaded imagery. Default grid remains useful where imagery is disabled/unavailable, and attribution remains readable over imagery.
- Dispose every resource on source changes and unmount. Resizing and theme changes must not recreate the engine. Region focus must not retain misplaced old tiles.

### UI and provider behavior

- Resolve source from the existing public Mapbox token helpers; refresh it on runtime-env changes. Do not embed credentials, introduce a second provider, or print token-bearing URLs.
- Use shared shadcn/UI primitives and semantic tokens for a compact imagery control/status and a retry action if needed. Retain camera controls. Missing credentials should point to existing environment settings with concrete setup guidance.
- Show required source attribution with working links, visibly while imagery is enabled. Check Mapbox attribution/logo requirements against official documentation; use existing assets/primitives where possible.
- Present loading, partially unavailable/error, no configuration, and flat-imagery states without blocking the rest of the workspace. Avoid a persistent verbose debug panel.
- No domain-asset, DEM, LiDAR or vector street requests as a side effect of enabling imagery.

## Task cards and ownership

### T1 — Geographic tile selection and geometry (implementation subagent)

Own `scene/camera.ts`, new `scene/imagery/tile-geometry.ts`, and `tests/twin-imagery-geometry.test.ts`; may update existing camera tests for intentional geographic behavior. Do not edit shared types, React scene integration, provider UI, manifests or streaming layer.

Expose `getFrame(): TwinLocalFrame` on the object returned by `createTwinCamera`. Export selection and mesh geometry functions using the parent-owned shared contracts. Check installed tilebelt and Babylon types before implementation. Address antimeridian, polar limits, projected UV orientation, plan/perspective camera footprints, bounded LOD selection and frame rebasing. Keep geographic projection documented as regional visualization rather than survey measurement.

Exact exports: `selectImageryTiles(camera: ArcRotateCamera, frame: TwinLocalFrame, source: ImagerySource): ImageryTile[]` (empty outside source coverage), and `createImageryTileVertexData(tile: ImageryTile, frame: TwinLocalFrame): VertexData`. `TwinSceneProps` adds `imagerySource?: ImagerySource | null`, `onImageryStatus?(status: ImageryStatus): void`, and `imageryRetryGeneration?: number`.

Acceptance: deterministic unit/NullEngine tests cover neighboring seams, UV orientation, date line, source zoom clamp, tile-count bound, resize/plan/tilt selection, invalid coordinates, and polar coverage. Camera behavior remains intact. Handoff: files, tests, edge-case limits, exact exports. No commits.

### T2 — Bounded imagery streamer and Babylon renderer (implementation subagent)

Own new `scene/imagery/imagery-layer.ts`, `scene/imagery/tile-streamer.ts` if useful, and `tests/twin-imagery-streaming.test.ts`. Do not edit T1 files, shared types, TwinScene, workspace UI or manifests.

Implement `createImageryLayer(scene, navigation, source, onStatus)` returning `update()`, `setActive(boolean)`, `retry()`, `dispose()`. Navigation supplies `camera` and `getFrame()`. Consume T1 functions and shared contracts. Reuse Babylon primitives and browser cancellation; no deck renderer. Implement bounded requests/cache, late-result disposal, progressive parent coverage, valid texture orientation, sanitized errors, pause/recovery and explicit cleanup. Injectable narrow fetch/resource seams are acceptable only where they provide meaningful deterministic lifecycle tests.

Acceptance: tests demonstrate concurrency/resident caps, cancellation on pan/source disposal, no post-disposal attachment, cache reuse, finite failure behavior, retry, and correct resource releases. No assets/terrain requests. Handoff: files, checks, state transitions, limitations. No commits.

### T3 — Scene lifecycle and workspace imagery controls (implementation subagent)

Own `scene/TwinScene.tsx`, `scene/reference-grid.ts`, `ui/DigitalTwinMapWorkspace.tsx`, new product-specific imagery UI/provider files under `ui/` or `scene/imagery/source.ts`, and `tests/twin-imagery-source.test.ts`. Do not edit camera, tile geometry, streaming layer, shared types, manifests, access bootstrap or e2e.

Integrate the layer with engine lifecycle, camera updates, source changes, visibility/parking and cleanup. Resolve existing Mapbox runtime config. Add compact status/control and attribution using existing shared UI and semantic theme tokens, obey provider attribution guidance. Parent will provide `imagerySource`, `onImageryStatus` props and optional retry generation if necessary; coordinate details before changing the contract. Use explicit Golden-area camera focus when no region bounds are available; do not invent region data. Preserve local dev access and current API workflows. No terrain/assets. Handoff: files, checks, missing configuration behavior. No commits.

### T4 — Parent integration, independent review and QA

Own this plan, shared contracts, dependency declaration/lockfile, e2e tests, docs and cross-boundary integration. Preserve and checkpoint the already validated local-login changes separately. Record tasks in AgentQ and mark complete after accepted work. Inspect each implementation against contracts; delegate a read-only review when implementations finish.

Validate pure geometry/lifecycle tests, camera regressions, changed-file ESLint, TypeScript build and production bundling. Browser QA uses deterministic mocked imagery for geometry/orientation/failure/cancellation and existing API fixtures; also inspect the actual dev server using configured provider credentials if available, without logging tokens. Check rendered pixels, plan/3D, resize, dark/light, navigation persistence, pan/zoom requests, missing-key/error/retry, and absence of asset/DEM requests. Commit a coherent validated milestone locally. Do not push or deploy.

## Sequence

Write plan and contracts → T1/T2/T3 in parallel → integrate exports/lifecycle → independent code review → automated checks → real-browser functional and visual QA → fix findings → final checkpoint and report.

Critical path: camera geographic footprint and shared contracts → textured meshes → runtime integration → real-browser proof. Highest risks: raster UV orientation, horizon overfetch, stale responses after focus/source changes, and grid/mesh depth precision. These get explicit tests and pixel inspection rather than source-only assertions.

## Completion criteria

1. Real-region imagery renders in Babylon with correct north/south/east/west alignment.
2. Pan/zoom/orbit/plan/resize work without engine recreation, unbounded tile growth or stale misplaced meshes.
3. Missing credentials and provider errors remain recoverable; the camera/UI remain usable.
4. Source attribution is present; URLs containing tokens are not surfaced in error messages.
5. No elevation, LiDAR, domain asset or simulation-overlay streaming is introduced.
6. Tests/build/type/lint and browser checks pass; any external-provider limitation is reported honestly.

## Engineering review decisions before dispatch

- Keep one scene and one camera; no MapLibre compatibility facade.
- Keep one geographic transform and explicit frame changes; no separate imagery-only coordinate origin.
- Bound horizon coverage, requests and resident resources before integration.
- Delay elevation until the flat tile stream is proven end to end; geometry remains reusable for elevation samples.
- Keep frontend dev access independent of backend connectivity; imagery configuration is independently recoverable.
- Use focused engineering/code/visual review for this fixed milestone. Full interactive GStack strategy/onboarding workflows are not run because the user has already authorized implementation; no claim of those full workflow gates is made.

## Completed implementation and validation

Implemented T1–T3 with three subagents; parent integrated contracts, dependencies, documentation and browser tests. A separate read-only review found an extreme-pan projection issue. Automatic frame rebasing at 100 km resolved it; the reviewer confirmed observer ordering and same-frame mesh reprojection. Visual QA found and corrected overlapping imagery/weather controls.

Validation on 2026-11-06:

- Frontend suite: 3,553 tests, 3,552 passed, one skipped, zero failures.
- Digital twin browser suite: all seven tests passed, including geographic pixel alignment, plan/3D navigation, pan/zoom, resized dark UI, route persistence, imagery disable/enable, missing credentials, provider failure/retry and production denied-access behavior.
- Changed TypeScript/TSX ESLint and whitespace checks passed. Desktop TypeScript and production Vite build passed (`npm run build -w geolibre-desktop --ignore-scripts`; optional notebook prebuild omitted).
- Actual configured Mapbox source rendered in the running local dev server. Final compact dark viewport reported 25 selected tiles ready, zero pending and zero failed; full-size view also verified.
- No domain asset, elevation or LiDAR streaming added. Regional projection and Mercator coverage limitations are documented in `docs/digital-twin-babylon-imagery.md`.

Local development access was checkpointed separately in commit `7d2b76a6`. No push or deployment is part of this milestone.
