import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { createTwinCamera } from "./camera";
import type { TerrainSurface } from "./terrain/terrain";
import type { TwinCoordinate } from "./types";

/** CSS pixel coordinates relative to the persistent canvas, even on HiDPI displays. */
export function createGroundOverlay(canvas: HTMLCanvasElement, scene: Scene,
  navigation: ReturnType<typeof createTwinCamera>, surface: () => TerrainSurface | undefined, requestRender?: () => void) {
  const { camera, getFrame } = navigation;
  const identity = Matrix.Identity();
  function pick(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left, y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return null;
    const ray = scene.createPickingRay(x, y, null, camera);
    const hit = scene.pickWithRay(ray, mesh => mesh.isEnabled() && mesh.metadata?.groundTile === true);
    if (hit?.pickedPoint) return getFrame().toCoordinate(hit.pickedPoint);
    // The untextured grid lies on the frame's zero plane. Never pick the sky.
    if (ray.direction.y >= -1e-6) return null;
    const distance = -ray.origin.y / ray.direction.y;
    if (distance < 0 || distance > camera.maxZ) return null;
    return getFrame().toCoordinate(ray.origin.add(ray.direction.scale(distance)));
  }

  function subscribe(draw: (project: (point: TwinCoordinate) => Vector3, width: number, height: number) => void, revision?: () => number) {
    requestRender?.();
    let previous = "";
    let previousFrame: ReturnType<typeof getFrame> | undefined;
    let previousSurface: TerrainSurface | undefined;
    const observer = scene.onAfterRenderObservable.add(() => {
      const frame = getFrame(), terrain = surface();
      const width = canvas.clientWidth, height = canvas.clientHeight;
      const version = [camera.getViewMatrix().updateFlag, camera.getProjectionMatrix().updateFlag,
        width, height, terrain?.revision, revision?.()].join("/");
      if (previousFrame === frame && previousSurface === terrain && previous === version) return;
      previousFrame = frame;
      previousSurface = terrain;
      previous = version;
      const viewport = camera.viewport.toGlobal(width, height);
      draw(({ longitude, latitude, elevation: explicitElevation }) => {
        const elevation = explicitElevation ?? terrain?.sample(longitude, latitude) ?? frame.origin.elevation;
        return Vector3.Project(frame.toWorld({ longitude, latitude, elevation }), identity, scene.getTransformMatrix(), viewport);
      }, width, height);
    });
    return () => { scene.onAfterRenderObservable.remove(observer); };
  }
  return { canvas, pick, subscribe };
}

export type GroundOverlay = ReturnType<typeof createGroundOverlay>;
