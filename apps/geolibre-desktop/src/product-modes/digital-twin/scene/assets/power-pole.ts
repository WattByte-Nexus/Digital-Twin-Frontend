import { CreateBoxVertexData } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinderVertexData } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";

/** The instance scales to the survey radius and the base-to-top vector. */
export function createPoleShaft(scene: Scene) {
  const shaft = new Mesh("network-pole-template", scene);
  const data = CreateCylinderVertexData({
    height: 1, diameterBottom: 2, diameterTop: 1.48, tessellation: 20, subdivisions: 8,
  });
  const positions = data.positions!;
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const angle = Math.atan2(positions[i + 2], positions[i]);
    const height = positions[i + 1] + 0.5;
    const grain = 0.07 * Math.cos(9 * angle + height) + 0.05 * Math.sin(5 * angle);
    const shade = 0.91 + grain - 0.33 * (1 - height) ** 12;
    colors.push(shade, shade, shade, 1);
  }
  data.colors = colors;
  data.applyToMesh(shaft);
  return shaft;
}

/** One shared fitting in metres. The wire passes through the center at y=0. */
export function createPoleHead(scene: Scene) {
  const head = new Mesh("network-pole-head-template", scene);
  const parts: VertexData[] = [];
  function add(data: VertexData, x: number, y: number, shade: number, angle = 0) {
    data.transform(Matrix.RotationZ(angle).setTranslationFromFloats(x, y, 0));
    data.colors = new Array(data.positions!.length / 3 * 4).fill(shade);
    for (let i = 3; i < data.colors.length; i += 4) data.colors[i] = 1;
    parts.push(data);
  }
  add(CreateBoxVertexData({ width: 2.4, height: 0.16, depth: 0.15 }), 0, -0.38, 0.88);
  for (const side of [-1, 1]) {
    add(CreateBoxVertexData({ width: 0.98, height: 0.055, depth: 0.055 }), side * 0.42, -0.69, 0.5, side * 0.65);
    const pin = side * 0.99;
    add(CreateCylinderVertexData({ height: 0.33, diameter: 0.09, tessellation: 8 }), pin, -0.14, 0.52);
    for (const y of [-0.18, -0.11, -0.04]) {
      add(CreateCylinderVertexData({ height: 0.055, diameterBottom: 0.19, diameterTop: 0.12, tessellation: 10 }), pin, y, 1.38);
    }
  }
  add(CreateCylinderVertexData({ height: 0.105, diameter: 0.38, tessellation: 16 }), 0, -0.015, 0.51);
  parts[0].merge(parts.slice(1)).applyToMesh(head);
  return head;
}
