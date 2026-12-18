import type { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";

interface GroundedTree { crown: InstancedMesh; grounded: boolean }

const rim = Array.from({ length: 12 }, (_, i) => {
  const angle = i * Math.PI / 6;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});

/** Two non-pickable ground batches, independent of the survey depth buffer.
 * Contact occlusion stays at the base. Stretch the down-sun rim during daylight.
 */
export function createGroundShadows(scene: Scene, groundAt: (point: Vector3) => number | undefined) {
  const sun = scene.getLightByName("terrain-sun") as DirectionalLight | null;
  const direction = Vector3.Zero();
  const material = new StandardMaterial("ground-shadow-material", scene);
  material.disableLighting = true;
  material.disableDepthWrite = true;
  material.backFaceCulling = false;
  material.zOffset = -1;
  material.zOffsetUnits = -2;
  function batch(name: string) {
    const mesh = new Mesh(name, scene);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.hasVertexAlpha = true;
    mesh.alphaIndex = 1;
    return mesh;
  }
  let poles: Mesh | undefined, trees: Mesh | undefined;
  let poleMeshes: readonly InstancedMesh[] = [], treeMeshes: readonly GroundedTree[] = [];
  let visibility = { poles: true, trees: true };
  let visible = true;
  const sample = Vector3.Zero();
  function rebuild() {
    if (sun) direction.copyFrom(sun.direction);
    const gain = Math.min(1, Math.max(0, -direction.y * 5));
    let positions: number[] = [], colors: number[] = [], indices: number[] = [];
    function addContact(center: Vector3, radius: number, opacity: number) {
      const ground = groundAt(center);
      if (ground === undefined) return;
      const first = positions.length / 3;
      positions.push(center.x, ground + 0.035, center.z);
      colors.push(0, 0, 0, opacity);
      for (let i = 0; i < rim.length; i++) {
        const { x, z } = rim[i];
        const stretch = radius * (1 + gain * Math.max(0, direction.x * x + direction.z * z));
        sample.set(center.x + x * stretch, ground, center.z + z * stretch);
        const height = groundAt(sample);
        if (height === undefined) {
          // Don't bridge a gap in the ground coverage.
          positions.length = first * 3;
          colors.length = first * 4;
          return;
        }
        positions.push(sample.x, height + 0.035, sample.z);
        colors.push(0, 0, 0, 0);
      }
      for (let i = 0; i < rim.length; i++) indices.push(first, first + i + 1, first + (i + 1) % rim.length + 1);
    }
    function apply(mesh: Mesh | undefined, name: string) {
      if (!indices.length) {
        mesh?.dispose();
        return;
      }
      mesh ??= batch(name);
      const data = new VertexData();
      data.positions = positions;
      data.colors = colors;
      data.indices = indices;
      data.applyToMesh(mesh);
      return mesh;
    }
    if (visible && visibility.poles) {
      for (const pole of poleMeshes) {
        const base = Vector3.TransformCoordinates(new Vector3(0, -0.5, 0), pole.computeWorldMatrix(true));
        addContact(base, Math.max(0.7, pole.scaling.x * 5), 0.58);
      }
    }
    poles = apply(poles, "pole-contact-shadows");
    positions = []; colors = []; indices = [];
    if (visible && visibility.trees) {
      for (const { crown, grounded } of treeMeshes) {
        if (grounded) addContact(crown.position, Math.max(0.7, Math.min(crown.scaling.x, crown.scaling.z) / 2), 0.44);
      }
    }
    trees = apply(trees, "tree-contact-shadows");
  }
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (sun && !sun.direction.equals(direction)) rebuild();
  });
  return {
    update(nextPoles: readonly InstancedMesh[], nextTrees: readonly GroundedTree[]) {
      poleMeshes = nextPoles;
      treeMeshes = nextTrees;
      rebuild();
    },
    setVisibility(next: { poles: boolean; trees: boolean }) {
      if (visibility.poles === next.poles && visibility.trees === next.trees) return;
      visibility = next;
      rebuild();
    },
    setVisible(next: boolean) {
      if (visible === next) return;
      visible = next;
      rebuild();
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      poles?.dispose();
      trees?.dispose();
      material.dispose();
    },
  };
}
