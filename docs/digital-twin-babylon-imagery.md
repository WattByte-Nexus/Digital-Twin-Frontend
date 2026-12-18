# Babylon basemaps

The digital twin uses Babylon for its viewport, satellite imagery, terrain, independently controlled Mapbox Streets v8 reference layers, regional poles and conductors, segmented tree envelopes, and the published survey point cloud. Scenario placement and playback share the viewport.

## Live navigation

On wide screens the map controls share a row with the application tools. On the left side of the map, the arrow follows north as you orbit. Select it to face north. Below it are zoom, region reset and the bookmark for **Camera tools**. Right-click the ground for location actions. Right-drag still orbits. **Ground view** switches to a low-angle 3D perspective. Pan with arrows and rotate with Shift and arrows. A named view stores the target, projection, angles and radius in browser storage for the organization and region. Restoring it keeps the current data and visualization settings.

Choose **Widgets** to hide or show the compass, zoom buttons, camera tools, region reset, survey legend, weather, physics, monitoring, risk review and gap labels individually. Choices stay in this browser. **Restore all widgets** clears them. Hiding a widget leaves the underlying data and scene layers unchanged.

Press **F** to hide workspace controls and **Esc** to return. **Download scene PNG** captures the rendered scene, map labels and attribution. HTML controls and inspector labels stay out of the capture.

The viewer skips scene draws after camera inertia and point refinement settle. Input, layout, scene updates, streamed tiles and overlay subscriptions request fresh frames. Reference repaints and active physics continue to run. A skipped frame preserves the composited image even though the WebGL drawing buffer is discarded.

## Live visualization modes

Choose **Realistic**, **Engineering** or **Risk** in the map toolbar. Switching mode keeps the current camera, Plan or 3D projection, selection, edits, enabled layers and loaded point tiles. Scenario setup and playback use the regular scene presentation.

- **Realistic** shows sunlit terrain and buildings, contact shadows at tree and pole bases, and depth-shaded crowns. The soft shadows stretch away from the sun and sample ground around each base. They are approximate contact cues. They disappear when isolated and where ground cannot be estimated.
- **Engineering** gives conductors stronger contrast, shows finer points, removes contact shadows and replaces satellite texture with a matte material. Road strokes retain street context where the Roads & paths layer is enabled. The underlying satellite tiles remain cached.
- **Risk** mutes the scan and satellite imagery and highlights spans and surveyed crown boxes within the chosen radius. Open **Estimated crown gaps** to change the radius and inspect the closest tree for each matching span. Hidden assets remain part of the review. Opening a result reveals the pair. The radius defaults to 3 m and can be changed from 0.5 to 15 m. It is a visual review filter, not a regulatory threshold.
- **Raw LiDAR points** shows the selected published stream in its original RGB at 2 CSS pixels. It overrides the point styling in all three modes. It does not change sampling, switch survey streams or request unpublished source points.

The review indexes surveyed crown rectangles in a local metric frame with Flatbush. It rejects distant candidates before calculating the shortest 3D distance from the displayed conductor segments to each crown box. The closest gap per span determines list order. A zero gap means the curve touches or enters the box. The underlying points may still be clear of the wire. Inventory trees are excluded. Preview offsets, modeled sag and differences in elevation datum can all affect estimates. The 28-span Golden Loop demo comes from a specific archive and should never be used as a count for the live regional catalog.

### Preview crown removals

Use the scissors in **Estimated crown gaps** to exclude the listed tree across all spans. Compare counts at the same radius. A second crown may still be close enough to keep a span on the list. Undo the last exclusion or restore all. This local screening exercise leaves the underlying scan, measurements, asset records and simulation inputs intact.

### Inspect a gap

Select a span, pole or surveyed tree and use the arrows in **Summary** to step through nearby assets. The gap label tracks the displayed measurement in 3D. The full identifier remains in **Lineage**.

- **Clearance** draws a translucent tube with the review radius around the displayed wire. Changing the radius also updates Risk results.
- **Fall arc** swings the crown tip toward the selected infrastructure around an estimated ground pivot. It requires ground and a horizontal bearing. The arc illustrates a hypothetical direction.
- **Wind** shows the same manual or observed wind bearing at the crown tip and the wire when speed and direction are available. Arrow lengths are fixed. Height-specific measurements are unavailable. Successful Engine results add the solver's plan envelope on the original calculation chord. It does not infer a wind-displaced centerline or re-solve edited geometry. Consult the calculation status and weather time before interpreting the result.

The **Wire profile** samples 65 stations along the first displayed conductor, including sag and local support changes. Scrub the slider to move a matching marker in 3D. The vertical difference uses sampled survey or regional ground only. Missing samples leave breaks in the terrain trace. **Follow line** lists spans that share published support IDs within this region.

## Scenario and data overlays

Fire outlines use additional ground projections on long edges. A worker checks the selected tick against regional asset features. The count describes footprint intersections, without predicting damage. **Compare a run** overlays a completed run in the same region with a solid outline when both tick intervals are known. The elapsed time selects the most recent recorded sample at or before that time and stops at the last available comparison tick.

The ground picker intersects loaded terrain tiles or the grid plane. Scenario markers can be placed, selected and dragged. Collapsing the setup panel leaves the selected coordinates, point count and undo action visible. Expanding it restores manual entry. Playback controls sit below the map and stay attached when the scene expands. Run playback fits the recorded footprint and ignition points once. It projects the selected tick’s polygons, including interior rings, into a screen overlay that follows the camera. This overlay does not model occlusion behind ridges.

Data can preview a selected survey or an Engine single-band, north-up WGS84 GeoTIFF. The raster reader uses intersecting windows, overviews, nodata and mask samples, and the layer’s display range, opacity and palette. The range legend uses the same palette as the texture. The opacity slider changes the current and incoming tile materials without reading the raster again. Raster versions appear when supplied. Survey previews show the version and whether ground is included. Hide layer or End preview removes the preview.

## MapLibre comparison

The baseline for this review was `2ab68856`. The two viewers loaded the same archived Golden Loop crown tiles and asset records through a local API fixture. The opening images show each viewer’s own camera and layer choices. The archive covers 1,117,294 published points, 267 trees, 31 poles and 11 line records. It has no full scan or completed conductor calculation. For a second preview, running the Engine’s survey_power_lines publication step added 28 computed spans to the 11 measured fragments. The browser consumes these records without inferring connectivity.

| Workflow | Checked in Babylon | Remaining difference or check |
| --- | --- | --- |
| Open and navigate | Survey entry preserves the surface and frames connected supports or a central pole. Full extent, Isolate and Show map are available by the scene key. | Check survey alignment against a known vertical datum. |
| Find a street or asset | Upright labels, independent reference groups, asset picking, inspector, preview moves and resets | The toolbar controls map detail. Check label density on high-DPI displays. |
| Inspect a tree | Matching captured crowns suppress the synthetic shell. Inventory trees remain visible. | Test the current ground-inclusive scan at both neighborhood and individual tree scale. |
| Monitor lines | The selected span has a contrasting outline and shows calculation status and readings in the inspector. | The archive has pending records only. Check against current Engine weather. |
| Change time | Manual time changes sky, scene tint and directional terrain lighting. Auto uses a clear daylight view. | The old geographic night mask and raster saturation adjustments remain distinct. |
| Preview Data | An archived survey and a synthetic gradient rendered. A separate browser test covers opening another region’s survey. | Check a production masked GeoTIFF and a non-active published survey under a real session. |
| Set up and replay a run | Placement, drag, pause, undo, redo, tick changes and overlay removal passed with fixtures. | Compare a real run against its recorded geometry in Plan and at steep viewing angles. |

A local in-memory projection benchmark used 1,717,294 samples across 46 Golden Loop PNTS tiles, including parent previews. After one warm-up, the median of seven passes fell from 516.12 ms to 366.87 ms with cached projection constants and early convergence. This measures coordinate conversion only. It excludes I/O, decoding, GPU drawing and interaction latency.

For performance comparisons, use the same machine, window size, device pixel ratio, survey version, camera route and cache state. Record time to the first usable view, p95 frame time during an orbit, tile and point residency, and idle network bytes. Repeat the route after switching regions to check resource release. The browser correctness tests use software WebGL and do not establish hardware frame rates.

## Configuration

Use the existing public `VITE_MAPBOX_ACCESS_TOKEN` configuration, or the runtime Environment Variables settings in the expert workspace. Runtime changes apply without recreating the Babylon engine. Build environment changes require restarting the dev server or rebuilding the deployment. Do not put secret server tokens in frontend configuration.

The top toolbar’s Surface menu switches between Satellite imagery, Map (vector-painted streets and labels), and No basemap. It also exposes retry and configuration help when needed. Both styles use the same bounded Babylon tile pipeline; switching preserves the camera and canvas. Street-map content uses Mapbox Streets v8 vector data through zoom 16; closer views crop the parent geometry into overzoomed tiles through zoom 22. Without a configured token, camera navigation and the reference grid remain available. A missing backend does not block the development viewport. If a region has no bounds, the initial view is the existing Golden-area viewing location; this does not create a region or fabricate Engine data.

The Mapbox logo and attribution links sit over the bottom right corner of the map while a basemap is enabled. Maxar attribution applies only to satellite imagery. Satellite imagery remains the same in light/dark UI themes; vector map paint and menus follow the active theme.

## Coordinate model

Geographic identities are longitude/latitude in WGS84. The camera owns one regional azimuthal-equidistant frame, with east/north represented on Babylon's X/Z plane. Orbit, pan and bounds with known elevations within 2 km preserve that frame. Distant or unanchored bounds, explicit point focus and panning more than 100 km from the origin rebase it while preserving the camera pose and geographic center; all resident tile meshes are then reprojected together.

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

The camera-centered sky dome uses vertex colors and disappears in Plan. Auto uses a sunny sky regardless of observed weather. Manual time previews the regional solar position, including twilight and night. Haze starts at least 600 m away and at least four camera radii from the viewer. Terrain normals follow the slopes and exclude vertical tile skirts. Showing survey points reduces satellite brightness. Data colors and captured points use unlit materials. The screen tint sits above the WebGL image and below the labels.

## Renderer stability checks

Terrain sampling normalizes floating-point coordinates at exact DEM boundaries and uses the loaded adjoining tile when its neighbor is unavailable. Shared edges retain elevation while tiles arrive or leave the cache. Camera distance is clamped before calculating terrain clearance, so trying to zoom past the minimum distance does not change tilt.

Elevation changes invalidate only imagery meshes overlapping the changed DEM coverage, including the pixel border needed for bilinear interpolation and wrapped date-line neighbors. Hidden cached meshes update when they become visible again. Geographic rebasing still reprojects visible meshes together. Tile counters remain available on the canvas for diagnostics; React receives only the loading/error/ready phase needed by the toolbar, avoiding a workspace render for each tile arrival.

Tile selection projects the resident terrain elevation interval into the camera footprint, so raised slopes and lower valleys stay covered at the screen edges. The same conservative bounds apply when refining child tiles. A ground margin of one quarter of the camera radius loads beyond the viewport before short pans expose new ground. Elevation bounds are calculated when DEMs arrive or leave the cache, not by scanning pixels during movement; the 64 selected / 128 resident tile limits remain unchanged.

The renderer regression suite covers geographic alignment, uneven terrain edges, date-line wrapping, detail transitions, camera gestures and limits, delayed tiles, provider failure/retry, and physics pickup/release. The streaming stress test exercises 1,536 loads across twelve mixed-detail views, with six concurrent requests and 128 resident entries, and verifies that each resource is disposed exactly once. The browser navigation test visits 24 pan/zoom/tilt stops across satellite and map styles, counts live WebGL textures and buffers, and verifies that removing the basemap returns allocations to the reference-grid baseline without replacing the canvas. This checks resource lifetime and bounded allocation counts; it does not measure driver memory in bytes or establish a frame-rate target for every device.

Run `node --import tsx --test tests/twin-*.test.ts` for renderer unit checks. Build the desktop app before running `npx playwright test e2e/digital-twin-ui.spec.ts`; Playwright reuses an existing preview server, so its served build must be current. Live-provider visual checks complement deterministic fixtures, especially close oblique views and the transition back to regional terrain.

## Implementation

- `scene/terrain/terrain.ts`: Terrarium decoding, elevation sampling, bounded requests and cache.
- `scene/camera.ts`: shared geographic frame and camera.
- `scene/imagery/tile-geometry.ts`: visible tile selection and raster-aligned mesh geometry.
- `scene/imagery/tile-streamer.ts`: bounded requests, cache and progressive coverage.
- `scene/imagery/imagery-layer.ts`: texture loading, streaming, and scene updates.
- `scene/imagery/imagery-tile.ts`: native mesh ownership and scoped terrain reprojection.
- `scene/imagery/source.ts`: existing provider configuration.
- `scene/TwinScene.tsx`: rendering/visibility/source lifecycle.
- `ui/imagery/TwinImageryControls.tsx`: imagery controls, status and attribution.

The detailed task plan and acceptance criteria are in `agents/babylon-imagery-streaming-plan.md`.

Mapbox Streets v8 schema: https://docs.mapbox.com/data/tilesets/reference/mapbox-streets-v8/

## Reference layers

The toolbar's **Layers** menu groups reference labels and geographic detail in one dropdown, which stays open while toggling multiple categories:

- City/place names, road names and route numbers, points of interest, water names.
- Roads/paths, water features, buildings, parks/green space, administrative boundaries.

**Buildings** uses the Streets vector layer. In perspective from zoom 15, extrudable footprints with valid heights get terrain-anchored walls and flat roofs. Roof tones and shading are illustrative. Buildings always share the ground depth buffer so hills hide distant roofs. The map uses the published survey ground grid when available. For a scan without a grid, the viewer estimates the local surface from measured pole bases and the lower limits of segmented crowns. The surface blends into the regional terrain beyond the scan. This changes only how the map is drawn. Wire profiles and clearance calculations retain the original data. In Realistic, nearby walls can hide survey objects behind them. Engineering and Risk keep poles and conductors visible through foliage. Plan retains footprints. Missing heights do not generate invented buildings. These meshes provide context only and do not affect picking, terrain, asset clearances or simulations.

Settings survive satellite/map switches and workspace navigation. Roads and their lettering toggle independently. The regular map has no baked-in labels, so the same controls work on both surfaces. The physics experiment buttons are no longer exposed in the workspace toolbar; the isolated native physics module remains available in `scene/physics-test.ts`.

`scene/reference/vector-data.ts` shares overzoomed MVT requests and retains up to 64 decoded parent tiles. The reference streamer allows six loads and 128 resources. At 256 px, 128 mipmapped RGBA reference textures total approximately 43 MiB, down from 171 MiB at 512 px. This estimate excludes the separate label canvas, imagery, geometry, decoded data and driver overhead.

`scene/reference/paint.ts` limits satellite road strokes by class and zoom. Map retains the full street treatment. `scene/reference/labels.ts` projects visible anchors onto one screen canvas, ranks places ahead of minor roads and points of interest, and checks names and collisions across tile boundaries. Text stays horizontal during tilt. The canvas redraws when the camera, terrain, viewport, visible tiles or style changes.

`scene/reference/reference-layer.ts` uses the imagery footprint and terrain sampler. Satellite overlays omit skirts and apply depth bias only to their surface. Loaded data is reused for toggle changes; visible textures repaint in batches of two per frame and hidden textures repaint before returning. Switching to No basemap disposes reference GPU resources and aborts pending requests. Provider failures show a retry action in Layers, independently of satellite loading.

The regression suite verifies all nine categories, independent road/label visibility, overzoom alignment, shared request cancellation, visible label pixels after toggling, stable camera state, and resource cleanup.

## Regional poles and conductors

The visible Live scene (and scenario builder) loads the selected, authorized catalog region through the existing `GET /api/v1/regions/{regionId}/assets` client. Requests are serialized every ten seconds. A repeated ETag skips parsing and publishing an unchanged asset list. After a failed request, the next successful response always republishes the catalog. Hidden tabs and parked scenes stop polling; returning or coming online refreshes immediately. Region/API changes abort the previous request and clear the previous region's geometry immediately. An empty catalog clears the layer. A refresh failure retains that region's last successful geometry and reports it as stale in the existing monitoring control.

`scene/assets/network-geometry.ts` reads canonical `power_pole` and `power_line` records. Pole bases, tops, radii, and conductor elevations remain in the Engine's normalized metres. Computed survey connections draw between the measured pole tops, including their lean. The inspector retains the Engine’s original calculation coordinates. When both supports resolve, the scene omits standalone wire traces from that capture version. The catalog keeps every trace, and surveys without computed connections still render their measured paths. Non-survey line bundles use the supplied lateral/vertical conductor offsets. Spans with only endpoints use the Engine’s static sag or the value derived from cable properties. When those inputs are absent, the inspector labels the sag as a visual estimate. The drop at midspan is then 2% of the horizontal distance, capped at 2 m. A 16-segment parabola follows the displayed attachments as poles move. Measured curves retain their interior samples without additional sag. Picking, focus and tree-gap estimates use the displayed paths. The display does not change physics inputs. Segmented trees use their measured WGS84/elevation bounding boxes and point counts. Inventory trees use modeled dimensions (8 m height and 2.5 m radius when unspecified) and are excluded from measured crown gaps.

`scene/assets/network-layer.ts` uses shared meshes for tapered timber shafts and braced crossarms with ribbed insulators. The fittings are illustrative. Crossarms face across the longest connected span. Shafts and fittings share a material, and conductors use a batched line system. Pole and conductor colors come from the survey theme. A wider, non-pickable line behind the selected path follows edits to the conductor and its supports. Lines are a screen-width visualization of the supplied paths, not solid conductor collision geometry. Unchanged snapshots and normal camera movement reuse meshes. A geographic rebase rebuilds positions in the new local frame; terrain tile arrivals never change surveyed elevations. Full regional catalogs are loaded through the current API; this is not spatial asset streaming.

The local development viewport stays usable without the Engine. An unassigned workspace loads no regional assets and never substitutes fixtures. To see actual assets, connect an available Engine and select a region containing poles/lines. Select an object to inspect it. Live shows the latest conductor calculations and links each span to its catalog entry when the region has conductors.

Tests cover API-to-mesh dimensions and alignment, bundle offsets, measured fragments, geographic rebasing, stable resources on unchanged polls, disposal, visible GPU pixels, empty catalogs, refresh errors/recovery, and cancellation across region changes. Browser fixtures are isolated test responses and are never inserted into the Engine.


## Published survey streaming

The Layers menu includes independent point-cloud, tree, pole, and conductor visibility. Full scan resolves `full/tileset.json` relative to the published descriptor; Tree crowns uses the descriptor's `tileset.json`. These are the current Engine recipe's actual views, not frontend color-based classification. The crown view compresses bright neutral highlights with a muted foliage tint. In Realistic mode the full scan keeps the original RGB at point centers. Neither mode edits or drops source points for color correction. The viewer hides modeled crowns for matching survey versions while their points are loaded. Measured bounds remain optional. Moving a tree or the survey shows the proxy again for spatial editing.

`ui/use-twin-point-cloud.ts` follows the authorized region's active dataset and version. Serialized metadata polling pauses when parked or hidden, cancels obsolete requests, and preserves a published version during replacement-build failures. No hard-coded Golden dataset or fixture enters the application. Catalog and tile errors offer explicit retry in Layers. Source attribution is displayed there too.

`scene/point-cloud` implements native Babylon point meshes, loads PNTS with loaders.gl, and selects an ECEF REPLACE hierarchy by screen-space error and frustum. The same one-million-point budget and projected detail threshold apply during navigation and at rest, so zooming preserves loaded crown detail. Coarse coverage stays until the selected child branches are ready. A bounded worker grid estimates local spacing and depth below the upper surface. Dense areas use smaller points. Nearby crown points become elliptical and darker under the canopy. Styled points range from 1.6 to 6 CSS pixels, capped at 3 in Engineering. Opaque depth writes keep overlapping points free of bright rims. Each tree uses an instance of one shared, matte trunk mesh. Its flared base, bark shading, bends and forks are modeled visual details. Ground position and canopy attachment follow the original placement rules. Requests are bounded at six, residency at 128 tiles/two million points/256 MiB of accounted point buffers. These budgets exclude browser/driver overhead and other map layers. Hidden content is cached for revisits within those limits; obsolete requests and disposed layers release their resources.

PNTS decoding and exact ECEF-to-regional projection run in a module worker. Source offsets stay in the worker for rebasing; vertex buffers transfer to the renderer. Ordinary camera movement does not reproject points. Survey focus uses the published bounding volume's elevation, so a high-altitude survey can be framed without a basemap. The survey's native elevations are never shifted to match terrain; the VGGT source's unverified vertical datum remains a data-quality limitation.

The configured local Engine at `http://127.0.0.1:8000` was offline during implementation. Local archived Golden artifacts contain crown-only builds through recipe 9, not the current recipe-12 full-scan publication. An archived Golden crown hierarchy was rendered in an isolated browser test (31 tiles, 1.22 million resident points including parent previews); deterministic browser fixtures verify the current publication layout. The navigation grid is hidden while survey points are visible so its reference ground cannot occlude points below the focus elevation. Neither proves access to the newest deployed Golden survey. The local development proxy now targets `https://api-dev.nexus.ipss.ai`. Its readiness check returns 200 through the local browser, while the region catalog returns 401 until authenticated. The configured login callback is on `https://dev.digital-twin.wattbyte-nexus.com`; that host-scoped session does not automatically authenticate localhost. Authenticated delivery and the active optimized publication remain unverified.
