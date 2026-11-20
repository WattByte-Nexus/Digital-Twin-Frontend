import { Camera } from "@babylonjs/core/Cameras/camera";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { DAY_HORIZON, DAY_SKY } from "../weather-time-of-day-presentation";

/** Camera-centered daylight sky using the former map's blue/horizon palette. */
export function createTwinSky(scene: Scene, camera: ArcRotateCamera, showDaylight: () => boolean) {
  const sky = CreateSphere("twin-sky", { diameter: 2, segments: 32, sideOrientation: Mesh.BACKSIDE }, scene);
  sky.infiniteDistance = true;
  sky.isPickable = false;
  sky.applyFog = false;
  sky.alwaysSelectAsActiveMesh = true;
  const positions = sky.getVerticesData(VertexBuffer.PositionKind)!;
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const height = Math.max(0, Math.min(1, positions[i + 1] / 0.7));
    const blend = height * height * (3 - 2 * height);
    for (let channel = 0; channel < 3; channel++) {
      colors.push((DAY_HORIZON[channel] + (DAY_SKY[channel] - DAY_HORIZON[channel]) * blend) / 255);
    }
    colors.push(1);
  }
  sky.setVerticesData(VertexBuffer.ColorKind, colors);
  const material = new StandardMaterial("twin-sky-material", scene);
  material.disableLighting = true;
  material.emissiveColor = Color3.White();
  material.disableDepthWrite = true;
  sky.material = material;
  const update = () => {
    // Remain beyond the bounded terrain footprint and inside the far clip plane
    // at every zoom. Infinite distance follows panning and geographic rebasing.
    sky.scaling.setAll(camera.maxZ * 0.45);
    sky.setEnabled(camera.mode !== Camera.ORTHOGRAPHIC_CAMERA && showDaylight());
  };
  update();
  const observer = scene.onBeforeRenderObservable.add(update);
  return {
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      sky.dispose();
      material.dispose();
    },
  };
}
