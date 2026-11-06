import type { TerrainSurface } from "../terrain/terrain";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { TwinLocalFrame } from "../camera";
import { createImageryTileVertexData, selectImageryTiles } from "./tile-geometry";
import { createTileStreamer, ImageryLoadError } from "./tile-streamer";
import type { ImagerySource, ImageryStatus, ImageryTile } from "./types";

/** The blob URL never contains credentials; all request errors are reduced to safe messages. */
async function loadTexture(scene: Scene, source: ImagerySource, tile: ImageryTile, cancellation: AbortSignal) {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(20_000)]);
  const url = source.urlTemplate.replaceAll("{z}", String(tile.z)).replaceAll("{x}", String(tile.x)).replaceAll("{y}", String(tile.y));
  let response: Response;
  try { response = await fetch(url, { signal, credentials: "omit" }); }
  catch { throw new ImageryLoadError(); }
  if (!response.ok) throw new ImageryLoadError([401, 403, 429].includes(response.status), [404, 410].includes(response.status));
  const blob = await response.blob();
  signal.throwIfAborted();
  if (!blob.type.startsWith("image/")) throw new ImageryLoadError();
  const blobUrl = URL.createObjectURL(blob);
  return new Promise<Texture>((resolve, reject) => {
    let texture: Texture | undefined;
    let settled = false;
    const removeAbort = () => signal.removeEventListener("abort", abort);
    const fail = () => {
      if (settled) return;
      settled = true;
      texture?.dispose();
      removeAbort();
      URL.revokeObjectURL(blobUrl);
      reject(new ImageryLoadError());
    };
    const abort = () => fail();
    signal.addEventListener("abort", abort, { once: true });
    try {
      // Geometry's north edge uses v=1. Flip image upload so XYZ's north row stays north.
      texture = new Texture(blobUrl, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE,
        () => queueMicrotask(() => {
          if (settled) return;
          if (signal.aborted) { fail(); return; }
          settled = true;
          removeAbort();
          // Keep the source available for Babylon's WebGL-context restoration, then release it
          // with the cached texture. A source switch disposes every cached texture and URL.
          texture!.onDisposeObservable.addOnce(() => URL.revokeObjectURL(blobUrl));
          resolve(texture!);
        }), fail);
      texture.name = `satellite-${tile.key}`;
      texture.anisotropicFilteringLevel = Math.min(16, scene.getEngine().getCaps().maxAnisotropy);
      texture.wrapU = Texture.CLAMP_ADDRESSMODE;
      texture.wrapV = Texture.CLAMP_ADDRESSMODE;
      if (settled) texture.dispose();
      if (signal.aborted) fail();
    } catch { fail(); }
  });
}

export function createImageryLayer(
  scene: Scene,
  navigation: { camera: ArcRotateCamera; getFrame(): TwinLocalFrame },
  source: ImagerySource,
  onStatus: (status: ImageryStatus) => void,
  terrain?: TerrainSurface,
) {
  let disposed = false;
  let lastFrame = navigation.getFrame();
  let lastCamera = "";
  let lastTerrainRevision = -1;
  const streamer = createTileStreamer(source.minZoom, async (tile, signal) => {
    const texture = await loadTexture(scene, source, tile, signal);
    if (signal.aborted || disposed) { texture.dispose(); throw new ImageryLoadError(); }
    const mesh = new Mesh(`satellite-${tile.key}`, scene);
    const material = new StandardMaterial(`satellite-${tile.key}`, scene);
    try {
      createImageryTileVertexData(tile, navigation.getFrame(), terrain?.sample).applyToMesh(mesh, true);
      mesh.isPickable = false;
      mesh.setEnabled(false);
      material.disableLighting = true;
      material.emissiveColor = Color3.White();
      material.diffuseTexture = texture;
      material.specularColor = Color3.Black();
      material.backFaceCulling = false;
      // Coverage swaps already prevent parent/child overlap. Keep real depth:
      // slope-scaled polygon offset pulls near-vertical terrain skirts through
      // the ground and exposes them as tall fins at tile boundaries.
      mesh.material = material;
    } catch {
      mesh.dispose(); material.dispose(); texture.dispose();
      throw new ImageryLoadError();
    }
    return {
      setVisible(visible: boolean) { mesh.setEnabled(visible); },
      reproject(frame: TwinLocalFrame) { createImageryTileVertexData(tile, frame, terrain?.sample).applyToMesh(mesh, true); },
      dispose() { mesh.dispose(); material.dispose(); texture.dispose(); },
    };
  }, onStatus);

  return {
    update() {
      if (disposed) return;
      const frame = navigation.getFrame();
      const camera = navigation.camera;
      const engine = scene.getEngine();
      const state = [camera.alpha, camera.beta, camera.radius, camera.target.x, camera.target.y, camera.target.z,
        camera.mode, camera.fov, camera.orthoLeft, camera.orthoRight, camera.orthoTop, camera.orthoBottom,
        engine.getRenderWidth(), engine.getRenderHeight()].join(",");
      const terrainChanged = lastTerrainRevision !== (terrain?.revision ?? -1);
      if (frame === lastFrame && state === lastCamera && !terrainChanged) return;
      if (frame !== lastFrame || terrainChanged) streamer.forEachResource((resource) => resource.reproject(frame));
      lastTerrainRevision = terrain?.revision ?? -1;
      lastFrame = frame;
      lastCamera = state;
      streamer.setSelection(selectImageryTiles(camera, frame, source));
    },
    setActive: streamer.setActive,
    retry: streamer.retry,
    dispose() { disposed = true; streamer.dispose(); },
  };
}
