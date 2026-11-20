import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Scene } from "@babylonjs/core/scene";
import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";

export function tokenColor(element: HTMLElement, token: string): Color3 {
  const color = getComputedStyle(element).getPropertyValue(token).trim();
  if (!color) throw new Error(`Missing scene theme color ${token}.`);
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("Canvas color conversion is unavailable.");
  context.fillStyle = `hsl(${color})`;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return new Color3(r / 255, g / 255, b / 255);
}

/** Navigation reference only. No terrain or geographic data is loaded. */
export function createReferenceGrid(scene: Scene, camera: ArcRotateCamera) {
  const lines: Vector3[][] = [];
  for (let i = -20; i <= 20; i++) {
    lines.push([new Vector3(i, 0, -20), new Vector3(i, 0, 20)]);
    lines.push([new Vector3(-20, 0, i), new Vector3(20, 0, i)]);
  }
  const grid = CreateLineSystem("navigation-grid", { lines }, scene);
  grid.isPickable = false;
  const ground = CreateGround("reference-ground", { width: 1, height: 1 }, scene);
  ground.isPickable = false;
  const material = new StandardMaterial("reference-ground-material", scene);
  material.disableLighting = true;
  // Keep the flat navigation grid visible when regional camera distances make
  // its tiny physical separation from the reference ground quantize away.
  material.zOffset = 2;
  material.zOffsetUnits = 2;
  ground.material = material;
  const observer = scene.onBeforeRenderObservable.add(() => {
    const spacing = 10 ** Math.floor(Math.log10(camera.radius / 12));
    grid.scaling.setAll(spacing);
    grid.position.set(Math.round(camera.target.x / spacing) * spacing, 0, Math.round(camera.target.z / spacing) * spacing);
    ground.scaling.set(camera.radius * 100, 1, camera.radius * 100);
    ground.position.set(camera.target.x, -camera.radius * 0.00001, camera.target.z);
  });
  return {
    setImageryVisible(visible: boolean) {
      // The scene clear color fills missing imagery. Do not draw a second,
      // almost coplanar ground surface underneath tiles: it can win rounded
      // depth tests and flash through them while the camera moves.
      grid.setEnabled(!visible);
      ground.setEnabled(!visible);
    },
    updateTheme(element: HTMLElement) {
      const background = tokenColor(element, "--background");
      scene.clearColor = new Color4(background.r, background.g, background.b, 1);
      material.emissiveColor = tokenColor(element, "--surface-subtle");
      grid.color = tokenColor(element, "--border");
    },
    dispose() { scene.onBeforeRenderObservable.remove(observer); },
  };
}
