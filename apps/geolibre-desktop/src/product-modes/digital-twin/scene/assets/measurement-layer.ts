import { Camera } from "@babylonjs/core/Cameras/camera";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { createTwinCamera } from "../camera";
import type { TwinSceneObjectId } from "../object-position";
import { SELECTION_RENDERING_GROUP } from "../rendering-groups";
import type { TwinCoordinate } from "../types";

export interface TwinNetworkMeasurement {
  start: TwinCoordinate;
  end: TwinCoordinate;
  assetIds: readonly TwinSceneObjectId[];
}

export function createMeasurementLayer(
  scene: Scene,
  navigation: ReturnType<typeof createTwinCamera>,
  assetVisible: (id: TwinSceneObjectId) => boolean,
) {
  let measurement: TwinNetworkMeasurement | null = null;
  let mesh: LinesMesh | undefined;
  let color: Color3 | undefined;
  let frame = navigation.getFrame();
  let projected: { start: Vector3; end: Vector3 } | undefined;
  let previousStartSize: number | undefined;
  let previousEndSize: number | undefined;
  const { camera } = navigation;

  function markSize(position: Vector3) {
    const engine = camera.getEngine();
    const height = Math.max(1, engine.getRenderHeight() * engine.getHardwareScalingLevel());
    const worldHeight = camera.mode === Camera.ORTHOGRAPHIC_CAMERA
      ? (camera.orthoTop ?? 1) - (camera.orthoBottom ?? -1)
      : 2 * Vector3.Distance(camera.position, position) * Math.tan(camera.fov / 2);
    return 4 * worldHeight / height;
  }

  function endpointMarks(center: Vector3, radius: number) {
    return [
      [center.add(new Vector3(-radius, 0, 0)), center.add(new Vector3(radius, 0, 0))],
      [center.add(new Vector3(0, -radius, 0)), center.add(new Vector3(0, radius, 0))],
      [center.add(new Vector3(0, 0, -radius)), center.add(new Vector3(0, 0, radius))],
    ];
  }

  function update() {
    if (!measurement || !measurement.assetIds.every(assetVisible)) {
      mesh?.setEnabled(false);
      return;
    }
    const nextFrame = navigation.getFrame();
    if (!projected || frame !== nextFrame) {
      frame = nextFrame;
      projected = { start: frame.toWorld(measurement.start), end: frame.toWorld(measurement.end) };
      previousStartSize = undefined;
    }
    const startSize = markSize(projected.start);
    const endSize = markSize(projected.end);
    if (!mesh || startSize !== previousStartSize || endSize !== previousEndSize) {
      const lines = [[projected.start, projected.end],
        ...endpointMarks(projected.start, startSize), ...endpointMarks(projected.end, endSize)];
      mesh = CreateLineSystem("network-measurement", { lines, instance: mesh, updatable: true, useVertexAlpha: false }, scene);
      mesh.isPickable = false;
      mesh.renderingGroupId = SELECTION_RENDERING_GROUP;
      if (color) mesh.color.copyFrom(color);
      previousStartSize = startSize;
      previousEndSize = endSize;
    }
    mesh.setEnabled(true);
  }

  return {
    update,
    setMeasurement(next: TwinNetworkMeasurement | null) {
      if (measurement === next) return;
      measurement = next;
      projected = undefined;
      update();
    },
    setColor(next: Color3) {
      color = next.clone();
      mesh?.color.copyFrom(color);
    },
    dispose() {
      mesh?.dispose(false, true);
      mesh = undefined;
    },
  };
}
