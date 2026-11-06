# Babylon basemaps

The digital twin uses Babylon for its viewport and streams Mapbox satellite or Streets XYZ raster tiles onto flat geographic ground. Elevation, LiDAR, utility assets, independently controlled vector labels and simulation overlays are separate capabilities and are not loaded by this layer.

## Configuration

Use the existing public `VITE_MAPBOX_ACCESS_TOKEN` configuration, or the runtime Environment Variables settings in the expert workspace. Runtime changes apply without recreating the Babylon engine. Build environment changes require restarting the dev server or rebuilding the deployment. Do not put secret server tokens in frontend configuration.

The top toolbar’s Surface menu switches between Satellite imagery, Map (Mapbox Streets v12, including rendered roads and labels), and No basemap. It also exposes retry and configuration help when needed. Both styles use the same bounded Babylon tile pipeline; switching preserves the camera and canvas. The Streets source uses the Mapbox Static Tiles API at 256px with zoom levels 0–22. Without a configured token, camera navigation and the reference grid remain available. A missing backend does not block the development viewport. If a region has no bounds, the initial view is the existing Golden-area viewing location; this does not create a region or fabricate Engine data.

Mapbox logo and attribution links remain visible in a compact bottom-right strip while a basemap is enabled. Maxar attribution applies only to satellite imagery. Basemap imagery remains the same in light/dark UI themes; the toolbar and its menu follow the active theme.

## Coordinate model

Geographic identities are longitude/latitude in WGS84. The camera owns one regional azimuthal-equidistant frame, with east/north represented on Babylon's X/Z plane. Ordinary orbit/pan preserve that frame. Explicit geographic focus, or panning more than 100 km from the origin, rebases it while preserving the camera pose and geographic center; all resident tile meshes are then reprojected together.

Raster rows are sampled uniformly in Web Mercator space before transforming into the regional frame, so imagery pixels and neighboring mesh edges align. Web Mercator imagery covers approximately 85.0511° south to 85.0511° north. Camera navigation beyond that remains possible, but satellite imagery is unavailable there. Wheel sensitivity compensates for camera inertia, so reduced-motion settings preserve useful zoom speed. The near clipping plane scales with camera distance to retain depth precision, and the reference grid/ground are hidden while imagery is active; the scene background fills unloaded areas without competing with tiles in the depth buffer.

The flat regional projection is not a globe renderer or a survey/engineering measurement model. At very coarse world views, triangles crossing the projection’s antipodal discontinuity are omitted rather than stretched across the scene.

## Loading and resource limits

Camera footprint and projected resolution determine tile coverage and detail. A bounded horizon prevents near-horizontal camera views from requesting an unbounded map. Selection is capped at 64 primary tiles and coarsens detail when necessary. Covering parent tiles remain visible while finer imagery loads. When zooming out beyond cached parent coverage, loaded descendant patches remain visible until coarser replacement coverage arrives; redundant descendants are hidden together when that coverage is ready. Under cache pressure, hidden entries are evicted before retained coverage so loading can continue within the resource limit.

The source loader allows six concurrent fetch/decode operations and 128 resident entries. At 256px RGBA with mipmaps, 128 textures use approximately 43 MiB before browser/driver, geometry, and in-flight decode overhead. The browser's HTTP cache is used; there is no persistent offline tile download.

Unused requests are cancelled. Hidden or parked scenes pause loading. Source changes and unmounts abort work and release meshes, materials, textures and blob URLs. Late results are disposed rather than attached to a stale scene. Provider failures have bounded behavior and an explicit retry; credential-bearing request URLs are not displayed in UI errors.

## Implementation

- `scene/camera.ts`: shared geographic frame and camera.
- `scene/imagery/tile-geometry.ts`: visible tile selection and raster-aligned mesh geometry.
- `scene/imagery/tile-streamer.ts`: bounded requests, cache and progressive coverage.
- `scene/imagery/imagery-layer.ts`: Babylon resource creation and reprojection.
- `scene/imagery/source.ts`: existing provider configuration.
- `scene/TwinScene.tsx`: rendering/visibility/source lifecycle.
- `ui/imagery/TwinImageryControls.tsx`: imagery controls, status and attribution.

The detailed task plan and acceptance criteria are in `agents/babylon-imagery-streaming-plan.md`.

Mapbox Streets raster endpoint: https://docs.mapbox.com/api/maps/static-tiles/
