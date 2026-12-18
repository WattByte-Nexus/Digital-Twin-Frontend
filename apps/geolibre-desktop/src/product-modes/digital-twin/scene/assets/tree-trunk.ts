import { CreateCylinderVertexData } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";

// Horizontal units are trunk radii. Keep the ground and crown at y = ±0.5
// so the same instance transform fits each sampled height.
function stem(start: number, end: number, radius: number, dx: number, dz: number) {
  const main = start === 0;
  const data = CreateCylinderVertexData({
    height: 1, diameterBottom: 2 * radius, diameterTop: radius * (main ? 0.7 : 0.3),
    tessellation: main ? 12 : 7, subdivisions: main ? 8 : 3,
  });
  const positions = data.positions!;
  const colors: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const t = positions[i + 1] + 0.5;
    const height = start + (end - start) * t;
    const angle = Math.atan2(positions[i + 2], positions[i]);
    const ridge = Math.cos(5 * angle + height);
    const flare = main ? (0.48 + 0.18 * ridge) * (1 - t) ** 16 : 0;
    const width = 1 + flare + 0.045 * ridge;
    const bend = t * (1.45 - 0.45 * t);
    positions[i] = positions[i] * width + dx * bend + 0.35 * Math.sin(height * Math.PI * 2);
    positions[i + 1] = height - 0.5;
    positions[i + 2] = positions[i + 2] * width + dz * bend + 0.23 * Math.sin(height * Math.PI);
    // Subtle longitudinal bark variation, darker at the root and under the canopy.
    const shade = 0.83 + 0.09 * ridge + 0.06 * Math.cos(angle * 3) - 0.25 * (2 * height - 1) ** 4;
    colors.push(shade, shade, shade, 1);
  }
  data.colors = colors;
  VertexData.ComputeNormals(positions, data.indices!, data.normals!);
  return data;
}

/** A single instanced mesh. The two small forks are visual details only. */
export function createTreeTrunk(scene: Scene) {
  const trunk = new Mesh("network-tree-trunk-template", scene);
  const geometry = stem(0, 1, 1, 0, 0);
  geometry.merge([stem(0.56, 0.94, 0.47, 3.7, 1.2), stem(0.66, 0.99, 0.39, -2.9, -2.4)]);
  geometry.applyToMesh(trunk);
  return trunk;
}
