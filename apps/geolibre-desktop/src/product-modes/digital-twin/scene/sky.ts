import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Camera } from "@babylonjs/core/Cameras/camera";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { WeatherSettingsValue } from "@geolibre/ui";
import { sunPositionAt } from "@geolibre/plugins/maplibre-sun";
import type { TwinCoordinate } from "./types";
import { weatherSettingsDateMs } from "../weather-settings-time";
import { timeOfDayLightingOverlay, timeOfDaySky } from "../weather-time-of-day-presentation";

/** Update the regional sky and color grade only when the solar inputs change. */
export function createTwinSky(scene: Scene, camera: ArcRotateCamera, showSky: () => boolean,
  settings: () => WeatherSettingsValue | undefined, center: () => TwinCoordinate, grade: HTMLElement) {
  const sun = new DirectionalLight("terrain-sun", Vector3.Down(), scene);
  const fill = new HemisphericLight("sky-fill", Vector3.Up(), scene);
  fill.intensity = 0.3;
  fill.diffuse.set(0.88, 0.94, 1);
  fill.groundColor.set(0.36, 0.31, 0.26);
  fill.specular.setAll(0);
  sun.specular.setAll(0);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  const sky = CreateSphere("twin-sky", { diameter: 2, segments: 32, sideOrientation: Mesh.BACKSIDE }, scene);
  sky.infiniteDistance = true;
  sky.isPickable = false;
  sky.applyFog = false;
  sky.alwaysSelectAsActiveMesh = true;
  const positions = sky.getVerticesData(VertexBuffer.PositionKind)!;
  let lastSettings: WeatherSettingsValue | undefined;
  let lastMinute = -1;
  let lastLocation: TwinCoordinate | undefined;
  let nextLocationCheck = 0;
  function updateLighting() {
    const value = settings();
    const minute = value?.mode === "auto" ? Math.floor(Date.now() / 60000) : 0;
    const now = performance.now();
    if (value === lastSettings && lastMinute === minute && now < nextLocationCheck) return;
    nextLocationCheck = now + 500;
    const location = center();
    if (value === lastSettings && lastMinute === minute && lastLocation
      && Math.abs(location.longitude - lastLocation.longitude) < 0.01
      && Math.abs(location.latitude - lastLocation.latitude) < 0.01) return;
    lastSettings = value;
    lastMinute = minute;
    lastLocation = location;
    const { altitude, azimuth } = value
      ? sunPositionAt(weatherSettingsDateMs(value), location.latitude, location.longitude)
      : { altitude: 90, azimuth: 0 };
    const bearing = azimuth * Math.PI / 180, angle = Math.max(0, altitude) * Math.PI / 180;
    const horizontal = Math.cos(angle);
    sun.direction.set(-Math.sin(bearing) * horizontal, -Math.sin(angle), -Math.cos(bearing) * horizontal);
    sun.intensity = 0.6 * Math.min(1, Math.max(0, altitude / 10));
    const warmth = Math.max(0, 1 - altitude / 30);
    sun.diffuse.set(1, 1 - warmth * 0.18, 1 - warmth * 0.38);
    const { sky: zenith, horizon } = timeOfDaySky(altitude);
    // Blend the far ground into the same muted horizon as the sky dome.
    const haze = horizon.map((channel, i) => (0.62 * channel + 0.38 * zenith[i]) / 255);
    scene.fogColor.set(haze[0], haze[1], haze[2]);
    const overlay = timeOfDayLightingOverlay(altitude);
    grade.style.backgroundColor = overlay.color;
    grade.style.opacity = String(overlay.opacity);
    const colors: number[] = [];
    for (let i = 0; i < positions.length; i += 3) {
      const height = Math.max(0, Math.min(1, positions[i + 1] / 0.7));
      const blend = height * height * (3 - 2 * height);
      for (let channel = 0; channel < 3; channel++) {
        colors.push(haze[channel] * (1 - blend) + zenith[channel] / 255 * blend);
      }
      colors.push(1);
    }
    sky.setVerticesData(VertexBuffer.ColorKind, colors);
  }
  const material = new StandardMaterial("twin-sky-material", scene);
  material.disableLighting = true;
  material.emissiveColor = Color3.White();
  material.disableDepthWrite = true;
  sky.material = material;
  const update = () => {
    // Remain beyond the bounded terrain footprint and inside the far clip plane
    // at every zoom. Infinite distance follows panning and geographic rebasing.
    updateLighting();
    sky.scaling.setAll(camera.maxZ * 0.45);
    const perspective = camera.mode !== Camera.ORTHOGRAPHIC_CAMERA && showSky();
    sky.setEnabled(perspective);
    scene.fogEnabled = perspective;
    // Preserve the inspection area at the target and haze only distant slopes.
    scene.fogStart = Math.max(140, camera.radius * 1.35);
    scene.fogEnd = Math.max(900, camera.radius * 9);
  };
  update();
  const observer = scene.onBeforeRenderObservable.add(update);
  return {
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      scene.fogMode = Scene.FOGMODE_NONE;
      sun.dispose();
      fill.dispose();
      sky.dispose();
      material.dispose();
    },
  };
}
