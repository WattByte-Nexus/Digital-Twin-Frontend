import { Camera } from "@babylonjs/core/Cameras/camera";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { Scene } from "@babylonjs/core/scene";
import type { createTwinCamera } from "../camera";
import { parsePointHierarchy, pointCloudDisplaySampling, ecefCoordinate, tileSphere, type PointCloudDisplaySampling, type PointTile } from "./geometry";
import { createPointProcessor, type PointProcessor, type PreparedPoints } from "./processor";
import type { TwinCoordinate, TwinPointCloudDataset, TwinVisualizationMode } from "../types";
import { coveringTiles, selectPointTiles } from "./selection";
import { IMPORTED_POSITION, type TwinSceneOffset } from "../object-position";
import { createPointSurface, setPointPresentation } from "./point-surface";
import { SURVEY_RENDERING_GROUP } from "../rendering-groups";
import { parseSurveyGround, type SurveyGround } from "../terrain/survey-ground";

export interface PointCloudStatus {
  phase: "disabled" | "loading" | "ready" | "error";
  loaded: number; pending: number; failed: number;
  residentBytes: number; residentPoints: number;
  center?: TwinCoordinate;
  displaySampling?: PointCloudDisplaySampling;
}
const MAX_POINTS = 2_000_000, MAX_BYTES = 256 * 1024 ** 2, MAX_TILES = 128, MAX_REQUESTS = 6;
interface Resident { mesh: Mesh; source: number; origin: Vector3; positions: Float32Array; points: number; bytes: number; used: number }

/** Native Babylon point rendering with a camera frontier and atomic parent replacement. */
export function createPointCloudLayer(scene: Scene, navigation: ReturnType<typeof createTwinCamera>, dataset: TwinPointCloudDataset, onStatus: (status: PointCloudStatus) => void, processor: PointProcessor = createPointProcessor(), onGround?: (grid: SurveyGround) => void) {
  const material = createPointSurface(scene, dataset);
  let active = true, visible = true, disposed = false, dirty = true;
  let root: PointTile | undefined;
  let displaySampling: PointCloudDisplaySampling | undefined;
  let manifestFailed = false;
  let manifest: AbortController | undefined;
  let frame = navigation.getFrame();
  let lastView = -1, lastProjection = -1, lastHeight = -1;
  let refineAt = 0;
  let statusKey = "";
  let projecting = 0;
  let offset = IMPORTED_POSITION;
  let rebaseGeneration = 0, rebaseNeeded = false;
  let tick = 0, sourceSequence = 0;
  const processing = new Map<PointTile,number>();
  const residents = new Map<PointTile, Resident>();
  const pending = new Map<PointTile, AbortController>();
  const failed = new Set<PointTile>();
  const spheres = new Map<PointTile, ReturnType<typeof tileSphere>>();
  let wanted = new Set<PointTile>();
  let frontier = new Set<PointTile>();
  function totals() {
    let points = 0, bytes = 0;
    for (const item of residents.values()) { points += item.points; bytes += item.bytes; }
    return { points, bytes };
  }
  function publish() {
    if (disposed) return;
    const { points, bytes } = totals();
    const status: PointCloudStatus = {
      phase: !active || !visible ? "disabled" : manifestFailed || failed.size ? "error"
        : !root || manifest || pending.size || projecting || (dirty && residents.size === 0) ? "loading" : "ready",
      loaded: residents.size, pending: pending.size + (manifest ? 1 : 0) + projecting, failed: failed.size + Number(manifestFailed), residentBytes: bytes, residentPoints: points,
      center: root ? ecefCoordinate(root.box[0], root.box[1], root.box[2]) : undefined,
      displaySampling,
    };
    const key = JSON.stringify(status);
    if (key !== statusKey) { statusKey = key; onStatus(status); }
  }
  function remove(tile: PointTile) { const item = residents.get(tile); if (item) { item.mesh.dispose(); processor.remove(item.source); } residents.delete(tile); }
  function cancel() {
    manifest?.abort(); manifest = undefined;
    for (const controller of pending.values()) controller.abort();
    pending.clear();
    rebaseGeneration++; projecting = 0;
    for (const item of residents.values()) processor.cancel(item.source);
    for (const source of processing.values()) processor.remove(source);
    processing.clear();
  }
  async function loadManifest() {
    const controller = new AbortController(); manifest = controller; publish();
    try {
      const response = await fetch(dataset.tilesetUrl, { signal: controller.signal, credentials: "same-origin" });
      if (!response.ok) throw new Error("Point-cloud manifest request failed.");
      const bytes = await readBounded(response, 16 * 1024 ** 2);
      if (disposed || controller.signal.aborted || manifest !== controller) return;
      const text = new TextDecoder().decode(bytes);
      const document = JSON.parse(text);
      const parsed = parsePointHierarchy(document, response.url || dataset.tilesetUrl);
      if (disposed || controller.signal.aborted || manifest !== controller) return;
      root = parsed;
      const ground = parseSurveyGround(document.asset?.extras?.surveyGround);
      if (ground) onGround?.(ground);
      displaySampling = pointCloudDisplaySampling(document);
      manifestFailed = false;
      dirty = true;
    } catch { if (!controller.signal.aborted && !disposed) manifestFailed = true; }
    finally { if (manifest === controller) manifest = undefined; publish(); }
  }
  function applyOffset(item: Resident) {
    item.mesh.position.set(item.origin.x + offset.east, item.origin.y + offset.up, item.origin.z + offset.north);
  }
  function place(item: Resident, data: PreparedPoints) {
    item.origin.set(data.origin[0], data.origin[1], data.origin[2]);
    item.positions = data.positions;
    applyOffset(item);
    item.mesh.setVerticesData(VertexBuffer.PositionKind, data.positions, false, 3);
    item.mesh.refreshBoundingInfo();
    if (data.colors) {
      item.mesh.setVerticesData(VertexBuffer.ColorKind, data.colors, false, 4);
    }
  }
  async function rebase() {
    const generation = ++rebaseGeneration;
    const targetFrame = frame;
    const entries = [...residents];
    projecting = entries.length;
    // The camera has changed coordinate frames. Present the rebased set atomically.
    for (const [,item] of entries) item.mesh.setEnabled(false);
    try {
      const prepared = await Promise.all(entries.map(async ([tile,item]) => ({ tile,item,data: await processor.project(item.source,targetFrame.origin) })));
      if (disposed || generation !== rebaseGeneration || targetFrame !== navigation.getFrame()) return;
      for (const {tile,item,data} of prepared) if (residents.get(tile) === item) place(item,data);
      rebaseNeeded = false;
    } catch { if (!disposed && generation === rebaseGeneration) { rebaseNeeded = false; for (const [tile] of entries) { remove(tile); failed.add(tile); } } }
    finally { if (generation === rebaseGeneration) { projecting = 0; dirty = true; publish(); } }
  }
  async function load(tile: PointTile) {
    const controller = new AbortController(); pending.set(tile, controller);
    const source = ++sourceSequence;
    try {
      const response = await fetch(tile.url!, { signal: controller.signal, credentials: "same-origin" });
      if (!response.ok) throw new Error("Point tile request failed.");
      const length = Number(response.headers.get("content-length"));
      if (length > 32 * 1024 ** 2) throw new Error("Point tile exceeds transfer budget.");
      const buffer = await readBounded(response, 32 * 1024 ** 2);
      if (disposed || controller.signal.aborted) return;
      let targetFrame = frame;
      processing.set(tile,source);
      let data = await processor.load(source, buffer, tile.points, targetFrame.origin);
      const colors = data.colors;
      while (!disposed && !controller.signal.aborted && targetFrame !== navigation.getFrame()) {
        targetFrame = navigation.getFrame(); data = await processor.project(source,targetFrame.origin);
      }
      if (disposed || controller.signal.aborted || pending.get(tile) !== controller || (!wanted.has(tile) && !refineAt)) { if (!disposed) processor.remove(source); return; }
      const mesh = new Mesh(`survey-points:${tile.id}`, scene);
      mesh.renderingGroupId = SURVEY_RENDERING_GROUP;
      mesh.material = material;
      mesh.isPickable = false;
      mesh.isUnIndexed = true;
      mesh.useVertexColors = true;
      mesh.hasVertexAlpha = false;
      const item: Resident = { mesh, source, origin: Vector3.Zero(), positions: data.positions, points: data.points, bytes: data.bytes, used: ++tick };
      try { place(item,{...data,colors}); } catch (error) { mesh.dispose(); throw error; }
      mesh.setEnabled(false);
      residents.set(tile, item);
    } catch { if (!disposed) { processor.remove(source); if (!controller.signal.aborted) failed.add(tile); } }
    finally { if (pending.get(tile) === controller) pending.delete(tile); if (processing.get(tile) === source) processing.delete(tile); dirty = true; publish(); }
  }
  function update() {
    if (disposed || !active || !visible) return;
    if (!root) { if (!manifest && !manifestFailed) void loadManifest(); publish(); return; }
    const camera = navigation.camera;
    const view = camera.getViewMatrix(), projection = camera.getProjectionMatrix();
    const height = Math.max(1, camera.getEngine().getRenderHeight() * camera.viewport.height);
    const changed = lastView !== view.updateFlag || lastProjection !== projection.updateFlag || lastHeight !== height;
    if (frame !== navigation.getFrame()) {
      frame = navigation.getFrame(); spheres.clear();
      rebaseNeeded = true;
      dirty = true;
    }
    if (rebaseNeeded && !projecting) void rebase();
    if (projecting) { publish(); return; }
    const now = performance.now();
    if (!dirty && !changed && (!refineAt || now < refineAt)) return;
    if (changed && lastView !== -1 && residents.size) refineAt = now + 140;
    if (now >= refineAt) refineAt = 0;
    lastView = view.updateFlag;
    lastProjection = projection.updateFlag;
    lastHeight = height;
    dirty = false;
    const planes = Frustum.GetPlanes(view.multiply(projection));
    const sphere = (tile: PointTile) => {
      let projected = spheres.get(tile);
      if (!projected) {
        projected = tileSphere(tile, frame);
        projected.center.addInPlaceFromFloats(offset.east, offset.up, offset.north);
        spheres.set(tile, projected);
      }
      return projected;
    };
    const inView = (tile: PointTile) => { const s = sphere(tile); return planes.every(plane => plane.dotCoordinate(s.center) >= -s.radius); };
    material.setFloat("renderHeight", height);
    material.setFloat("pixelRatio", 1 / camera.getEngine().getHardwareScalingLevel());
    material.setFloat("maxDiameter", refineAt ? 4 : 6);
    const resolution = (tile: PointTile) => camera.mode === Camera.ORTHOGRAPHIC_CAMERA
      ? Math.max(1e-6, ((camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1)) / height)
      : 2 * Math.max(1, Vector3.Distance(camera.position, sphere(tile).center) - sphere(tile).radius) * Math.tan(camera.fov / 2) / height;
    // Coarsen only onto ready parents. A missing or failed parent must
    // never hide its already loaded children during a pan.
    const score = (tile: PointTile) => tile.error / resolution(tile);
    const coarse = refineAt ? selectPointTiles(root, inView, tile => score(tile) / 3, 160_000) : null;
    frontier = new Set(coarse && coarse.every(tile => !tile.children.length || residents.has(tile))
      ? coarse : selectPointTiles(root, inView, score));
    wanted = new Set();
    for (const selected of frontier) for (let tile: PointTile | undefined = selected; tile; tile = tile.parent) if (tile.url) wanted.add(tile);
    for (const [tile, controller] of pending) if (!wanted.has(tile) && !(refineAt && inView(tile))) { controller.abort(); pending.delete(tile); const source = processing.get(tile); if (source !== undefined) { processor.remove(source); processing.delete(tile); } }
    // The metadata is bounded independently; only retain projected spheres for this view.
    if (spheres.size > 1024) spheres.clear();
    const drawn = new Set(coveringTiles(root, frontier, tile => residents.has(tile)));
    for (const [tile, item] of residents) { item.mesh.setEnabled(drawn.has(tile)); if (wanted.has(tile)) item.used = ++tick; }
    // Unneeded entries form the revisit cache. Evict oldest first before reserving work.
    const candidates = [...residents].filter(([tile]) => !wanted.has(tile) && !drawn.has(tile)).sort((a,b) => a[1].used - b[1].used);
    function reserve(tile: PointTile) {
      for (;;) {
        const total = totals();
        const reserved = [...pending.keys()].reduce((sum, node) => sum + node.points, 0);
        if (total.points + reserved + tile.points <= MAX_POINTS && total.bytes + (reserved + tile.points) * 68 <= MAX_BYTES && residents.size + pending.size < MAX_TILES) return true;
        const oldest = candidates.shift(); if (!oldest) return false; remove(oldest[0]);
      }
    }
    const depth = (tile: PointTile) => { let n = 0; for (let p = tile.parent; p; p = p.parent) n++; return n; };
    for (const tile of [...wanted].sort((a,b) => depth(a) - depth(b))) {
      if (pending.size >= MAX_REQUESTS) break;
      if (tile.points > MAX_POINTS || tile.points * 68 > MAX_BYTES) { failed.add(tile); continue; }
      if (!residents.has(tile) && !pending.has(tile) && !failed.has(tile) && reserve(tile)) void load(tile);
    }
    publish();
  }
  function sync() {
    if (!active || !visible) { cancel(); for (const item of residents.values()) item.mesh.setEnabled(false); }
    dirty = true; publish(); if (active && visible) update();
  }
  publish();
  return {
    update,
    setPresentation(mode: TwinVisualizationMode, raw: boolean) {
      setPointPresentation(material, mode, raw);
    },
    setOffset(next: TwinSceneOffset) {
      if (offset.east === next.east && offset.north === next.north && offset.up === next.up) return;
      offset = next;
      for (const item of residents.values()) applyOffset(item);
      spheres.clear();
      dirty = true;
    },
    pick(ray: Ray, nearTolerance: number, toleranceSlope: number, maxDistance: number) {
      if (!active || !visible || projecting || frame !== navigation.getFrame()) return undefined;
      let closest = maxDistance;
      let hit: Vector3 | undefined;
      const { origin, direction } = ray;
      for (const { mesh, positions } of residents.values()) {
        if (!mesh.isEnabled()) continue;
        const { center, radius } = mesh.getBoundingInfo().boundingSphere;
        const translation = mesh.position;
        const toSphere = center.add(translation).subtractInPlace(origin);
        const sphereDistance = Math.max(0, Vector3.Dot(toSphere, direction));
        const tolerance = nearTolerance + (sphereDistance + radius) * toleranceSlope;
        if (toSphere.lengthSquared() - sphereDistance * sphereDistance > (radius + tolerance) ** 2) continue;
        const startX = origin.x - translation.x, startY = origin.y - translation.y, startZ = origin.z - translation.z;
        for (let i = 0; i < positions.length; i += 3) {
          const x = positions[i] - startX, y = positions[i + 1] - startY, z = positions[i + 2] - startZ;
          const distance = x * direction.x + y * direction.y + z * direction.z;
          if (distance < 0 || distance >= closest) continue;
          const dx = x - distance * direction.x, dy = y - distance * direction.y, dz = z - distance * direction.z;
          const pixelRadius = nearTolerance + distance * toleranceSlope;
          if (dx * dx + dy * dy + dz * dz > pixelRadius * pixelRadius) continue;
          closest = distance;
          hit ??= Vector3.Zero();
          hit.set(positions[i] + translation.x, positions[i + 1] + translation.y, positions[i + 2] + translation.z);
        }
      }
      return hit;
    },
    setActive(value: boolean) { if (active !== value) { active = value; sync(); } },
    setVisible(value: boolean) { if (visible !== value) { visible = value; sync(); } },
    retry() { if (disposed) return; failed.clear(); manifestFailed = false; dirty = true; update(); },
    dispose() { if (disposed) return; disposed = true; cancel(); for (const tile of residents.keys()) remove(tile); material.dispose(); processor.dispose(); failed.clear(); spheres.clear(); wanted.clear(); frontier.clear(); root = undefined; },
  };
}

/** Enforce transfer limits even when a server omits or misreports Content-Length. */
async function readBounded(response: Response, limit: number): Promise<ArrayBuffer> {
  if (!response.body) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error("Point-cloud response exceeds transfer budget."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk,offset); offset += chunk.byteLength; }
  return result.buffer;
}
