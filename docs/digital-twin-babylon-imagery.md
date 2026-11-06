# Babylon basemaps

The digital twin uses Babylon for its viewport and drapes Mapbox satellite or Streets XYZ raster tiles over streamed elevation. LiDAR, utility assets, independently controlled vector labels and simulation overlays remain separate capabilities.

## Configuration

Use the existing public `VITE_MAPBOX_ACCESS_TOKEN` configuration, or the runtime Environment Variables settings in the expert workspace. Runtime changes apply without recreating the Babylon engine. Build environment changes require restarting the dev server or rebuilding the deployment. Do not put secret server tokens in frontend configuration.

The top toolbar’s Surface menu switches between Satellite imagery, Map (Mapbox Streets v12, including rendered roads and labels), and No basemap. It also exposes retry and configuration help when needed. Both styles use the same bounded Babylon tile pipeline; switching preserves the camera and canvas. The Streets source uses the Mapbox Static Tiles API at 256px with zoom levels 0–22. Without a configured token, camera navigation and the reference grid remain available. A missing backend does not block the development viewport. If a region has no bounds, the initial view is the existing Golden-area viewing location; this does not create a region or fabricate Engine data.

Mapbox logo and attribution links remain visible in a compact bottom-right strip while a basemap is enabled. Maxar attribution applies only to satellite imagery. Basemap imagery remains the same in light/dark UI themes; the toolbar and its menu follow the active theme.

## Coordinate model

Geographic identities are longitude/latitude in WGS84. The camera owns one regional azimuthal-equidistant frame, with east/north represented on Babylon's X/Z plane. Ordinary orbit/pan preserve that frame. Explicit geographic focus, or panning more than 100 km from the origin, rebases it while preserving the camera pose and geographic center; all resident tile meshes are then reprojected together.

Raster rows are sampled uniformly in Web Mercator space before transforming into the regional frame, so imagery pixels and neighboring mesh edges align. Web Mercator imagery covers approximately 85.0511° south to 85.0511° north. Camera navigation beyond that remains possible, but satellite imagery is unavailable there. Wheel sensitivity compensates for camera inertia, so reduced-motion settings preserve useful zoom speed. The near clipping plane scales with camera distance to retain depth precision, and the reference grid/ground are hidden while imagery is active; the scene background fills unloaded areas without competing with tiles in the depth buffer.

The regional projection is not a globe renderer or a survey/engineering measurement model. At very coarse world views, triangles crossing the projection’s antipodal discontinuity are omitted rather than stretched across the scene.

## Loading and resource limits

Camera footprint and projected resolution determine tile coverage and detail. A bounded horizon prevents near-horizontal camera views from requesting an unbounded map. Selection is capped at 64 primary tiles. Tilted views refine the foreground independently of the distant horizon instead of lowering detail across the whole image. Textures use up to 16× anisotropic filtering, capped by the GPU, to retain sharpness at oblique angles. Covering parent tiles remain visible while finer imagery loads; each group swaps together so differently tessellated terrain parents and children never overlap. Terrain materials use their real depth without polygon offset, which would pull steep edge skirts through neighboring surfaces. When zooming out beyond cached parent coverage, loaded descendant patches remain visible until coarser replacement coverage arrives; redundant descendants are hidden together when that coverage is ready. Under cache pressure, hidden entries are evicted before retained coverage so loading can continue within the resource limit.

The source loader allows six concurrent fetch/decode operations and 128 resident entries. At 256px RGBA with mipmaps, 128 textures use approximately 43 MiB before browser/driver, geometry, and in-flight decode overhead. The browser's HTTP cache is used; there is no persistent offline tile download.

Unused requests are cancelled. Hidden or parked scenes pause loading. Source changes and unmounts abort work and release meshes, materials, textures and blob URLs. Late results are disposed rather than attached to a stale scene. Provider failures have bounded behavior and an explicit retry; credential-bearing request URLs are not displayed in UI errors.

## Terrain and navigation

**Surface → Terrain** enables the same AWS Open Data Terrarium elevation source used by the former MapLibre renderer, up to source zoom 15. Terrain is enabled by default with a configured basemap; No basemap shows the reference grid. Elevation requests have their own six-request concurrency limit and 128-tile CPU cache (at most 32 MiB of height samples). RGB elevation decoding preserves fractional metres and uses bilinear sampling across loaded tile boundaries. Imagery meshes use elevation-aware subdivisions and edge skirts. Camera target height follows the sampled ground, and tilt is constrained to keep the eye above loaded terrain. Source failures show a retry action in the Surface menu; imagery remains available while elevation recovers. Switching Satellite/Map preserves the elevation cache.

- Left-drag empty ground: pan.
- Right-drag or Ctrl + left-drag: rotate horizontally and tilt vertically.
- Wheel/pinch: zoom; double-click: zoom in; Shift + double-click: zoom out.
- Arrow keys: pan; Shift + arrows: rotate/tilt; +/−: zoom; N or the compass: reset north.
- Left-drag a physics test object: pick it up; release: drop it.

Terrain represents ground elevation, not buildings visible in the photograph. Detailed engineering geometry remains a separate data layer.

## Renderer stability checks

Terrain sampling normalizes floating-point coordinates at exact DEM boundaries and uses the loaded adjoining tile when its neighbor is unavailable. Shared edges retain elevation while tiles arrive or leave the cache. Camera distance is clamped before calculating terrain clearance, so trying to zoom past the minimum distance does not change tilt.

The renderer regression suite covers geographic alignment, uneven terrain edges, date-line wrapping, detail transitions, camera gestures and limits, delayed tiles, provider failure/retry, and physics pickup/release. The streaming stress test exercises 1,536 loads across twelve mixed-detail views, with six concurrent requests and 128 resident entries, and verifies that each resource is disposed exactly once. The browser navigation test visits 24 pan/zoom/tilt stops across satellite and map styles, counts live WebGL textures and buffers, and verifies that removing the basemap returns allocations to the reference-grid baseline without replacing the canvas. This checks resource lifetime and bounded allocation counts; it does not measure driver memory in bytes or establish a frame-rate target for every device.

Run `node --import tsx --test tests/twin-*.test.ts` for renderer unit checks. Build the desktop app before running `npx playwright test e2e/digital-twin-ui.spec.ts`; Playwright reuses an existing preview server, so its served build must be current. Live-provider visual checks complement deterministic fixtures, especially close oblique views and the transition back to regional terrain.

## Implementation

- `scene/terrain/terrain.ts`: Terrarium decoding, elevation sampling, bounded requests and cache.
- `scene/camera.ts`: shared geographic frame and camera.
- `scene/imagery/tile-geometry.ts`: visible tile selection and raster-aligned mesh geometry.
- `scene/imagery/tile-streamer.ts`: bounded requests, cache and progressive coverage.
- `scene/imagery/imagery-layer.ts`: Babylon resource creation and reprojection.
- `scene/imagery/source.ts`: existing provider configuration.
- `scene/TwinScene.tsx`: rendering/visibility/source lifecycle.
- `ui/imagery/TwinImageryControls.tsx`: imagery controls, status and attribution.

The detailed task plan and acceptance criteria are in `agents/babylon-imagery-streaming-plan.md`.

Mapbox Streets raster endpoint: https://docs.mapbox.com/api/maps/static-tiles/

## Local physics experiment

The toolbar’s **Drop objects** action loads Babylon’s Havok WASM engine and drops a native box and sphere at the current viewing location. A hidden 400 m square static mesh collider samples the loaded terrain at the drop location (or the flat ground when terrain is disabled). The visible satellite tiles continue streaming independently of physics; photographed roofs have no collision geometry.

Left-drag either object to pick it up and move it across a camera-facing plane. The held body becomes animated and remains collidable; releasing the mouse restores dynamic gravity. Escape or losing focus also releases it. Empty-space pan, right-drag rotation, and wheel zoom retain their normal behavior. **Drop objects** replays the experiment, while **Clear objects** disposes its meshes, lights, physics bodies, drag behaviors, and physics world. Geographic rebasing clears the local experiment. The experiment loads only on request, so opening the map retains a useful regional view.
