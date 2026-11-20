import "@babylonjs/core/Meshes/instancedMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Scene } from "@babylonjs/core/scene";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { createTwinCamera } from "../camera";
import { assetSceneId, EMPTY_SCENE_OFFSETS, IMPORTED_POSITION, type TwinSceneOffset, type TwinSceneObjectId } from "../object-position";
import { conductorPaths, EMPTY_NETWORK_ASSETS, networkAssetGeometryKey, networkPoint, treeEnvelope, type TwinNetworkAsset } from "./network-geometry";

export interface TwinAssetVisibility { trees: boolean; poles: boolean; lines: boolean }

/** Shared measured pole/tree geometry and a conductor batch; rebuild only on catalog/rebase. */
export function createNetworkLayer(scene: Scene, navigation: ReturnType<typeof createTwinCamera>) {
  const template = CreateCylinder("network-pole-template", { height: 1, diameter: 2, tessellation: 12 }, scene);
  template.isVisible = false;
  template.isPickable = false;
  const material = new StandardMaterial("network-poles-material", scene);
  material.disableLighting = true;
  template.material = material;
  const treeTemplate = CreateBox("network-tree-envelope-template", { size: 1 }, scene);
  treeTemplate.isVisible = false;
  treeTemplate.isPickable = false;
  const treeMaterial = new StandardMaterial("network-tree-envelopes-material", scene);
  treeMaterial.disableLighting = true;
  treeMaterial.wireframe = true;
  treeTemplate.material = treeMaterial;
  let trees: InstancedMesh[] = [];
  let visibility: TwinAssetVisibility = { trees: true, poles: true, lines: true };
  let assets: readonly TwinNetworkAsset[] = EMPTY_NETWORK_ASSETS;
  let geometryKey = "";
  let frame = navigation.getFrame();
  let dirty = false;
  let poles: InstancedMesh[] = [];
  let lines: LinesMesh | undefined;
  let lineColor: Color3 | undefined;
  let disposed = false;
  let offsets = EMPTY_SCENE_OFFSETS;
  const instances = new Map<InstancedMesh, { id: TwinSceneObjectId; origin: Vector3; kind: "tree" | "power_pole" }>();
  const assetKinds = new Map<TwinSceneObjectId, TwinNetworkAsset["kind"]>();
  const conductors: { id: TwinSceneObjectId; points: Vector3[][]; placed: Vector3[][] }[] = [];
  const segmentOwners: TwinSceneObjectId[] = [];

  function place(next: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>, force = false) {
    for (const [mesh, { id, origin }] of instances) {
      if (!force && offsets.get(id) === next.get(id)) continue;
      const { east, up, north } = next.get(id) ?? IMPORTED_POSITION;
      mesh.position.set(origin.x + east, origin.y + up, origin.z + north);
    }
    let conductorsMoved = false;
    for (const { id, points, placed } of conductors) {
      if (!force && offsets.get(id) === next.get(id)) continue;
      const { east, up, north } = next.get(id) ?? IMPORTED_POSITION;
      points.forEach((path, pathIndex) => path.forEach((point, pointIndex) => {
        placed[pathIndex][pointIndex].set(point.x + east, point.y + up, point.z + north);
      }));
      conductorsMoved = true;
    }
    if (lines && conductorsMoved) {
      CreateLineSystem("network-conductors", { instance: lines, lines: conductors.flatMap(group => group.placed) });
    }
    offsets = next;
  }

  function clear() {
    for (const tree of trees) tree.dispose();
    trees = [];
    for (const pole of poles) pole.dispose();
    poles = [];
    lines?.dispose(false, true);
    lines = undefined;
    instances.clear();
    assetKinds.clear();
    conductors.length = 0;
    segmentOwners.length = 0;
  }

  function update() {
    if (disposed || (!dirty && frame === navigation.getFrame())) return;
    frame = navigation.getFrame();
    dirty = false;
    clear();
    for (const asset of assets) {
      const id = assetSceneId(asset.assetId);
      assetKinds.set(id, asset.kind);
      if (asset.kind === "power_line") {
        const points = conductorPaths(frame, asset);
        conductors.push({ id, points, placed: points.map(path => path.map(point => point.clone())) });
        for (const path of points) {
          for (let index = 1; index < path.length; index++) segmentOwners.push(id);
        }
        continue;
      }
      if (asset.kind === "tree") {
        const envelope = treeEnvelope(frame, asset);
        const tree = treeTemplate.createInstance(`network-tree:${asset.assetId}`);
        tree.isPickable = true;
        tree.metadata = { assetId: asset.assetId, regionId: asset.regionId, kind: asset.kind,
          sourceRef: asset.sourceRef, representation: "measured-envelope", segmentation: asset.segmentation };
        instances.set(tree, { id, origin: envelope.center, kind: asset.kind });
        tree.scaling.set(Math.abs(envelope.size.x), Math.abs(envelope.size.y), Math.abs(envelope.size.z));
        tree.setEnabled(visibility.trees);
        trees.push(tree);
        continue;
      }
      const base = networkPoint(frame, asset.base);
      const top = networkPoint(frame, asset.top);
      const direction = top.subtract(base);
      const height = direction.length();
      const pole = template.createInstance(`network-pole:${asset.assetId}`);
      pole.isPickable = true;
      pole.metadata = { assetId: asset.assetId, regionId: asset.regionId, kind: asset.kind };
      instances.set(pole, { id, origin: base.add(top).scale(0.5), kind: asset.kind });
      pole.scaling.set(asset.radiusM, height, asset.radiusM);
      pole.rotationQuaternion = Quaternion.Identity();
      Quaternion.FromUnitVectorsToRef(Vector3.UpReadOnly, direction.scale(1 / height), pole.rotationQuaternion);
      pole.setEnabled(visibility.poles);
      poles.push(pole);
    }
    if (conductors.length) {
      lines = CreateLineSystem("network-conductors", { lines: conductors.flatMap(group => group.placed), updatable: true, useVertexAlpha: false }, scene);
      lines.isPickable = true;
      lines.setEnabled(visibility.lines);
      if (lineColor) lines.color.copyFrom(lineColor);
    }
    place(offsets, true);
  }

  return {
    isVisible(id: TwinSceneObjectId) {
      const kind = assetKinds.get(id);
      return kind === "tree" ? visibility.trees : kind === "power_pole" ? visibility.poles : kind === "power_line" && visibility.lines;
    },
    setOffsets(next: ReadonlyMap<TwinSceneObjectId, TwinSceneOffset>) { place(next); },
    pick(ray: Ray, lineThreshold: number) {
      if (lines) lines.intersectionThreshold = lineThreshold;
      const infrastructure = scene.pickWithRay(ray, mesh =>
        mesh.isEnabled() && (mesh === lines || instances.get(mesh as InstancedMesh)?.kind === "power_pole"));
      const picked = infrastructure?.hit ? infrastructure : scene.pickWithRay(ray, mesh =>
        mesh.isEnabled() && instances.get(mesh as InstancedMesh)?.kind === "tree");
      if (!picked?.hit || !picked.pickedPoint || !picked.pickedMesh) return undefined;
      const id = picked.pickedMesh === lines
        ? segmentOwners[picked.faceId]
        : instances.get(picked.pickedMesh as InstancedMesh)?.id;
      return id ? { id, point: picked.pickedPoint } : undefined;
    },
    setAssets(next: readonly TwinNetworkAsset[]) {
      const nextKey = JSON.stringify(next.map(networkAssetGeometryKey));
      if (nextKey === geometryKey) return;
      assets = next;
      geometryKey = nextKey;
      dirty = true;
      update();
    },
    setVisibility(next: TwinAssetVisibility) {
      if (disposed) return;
      visibility = { ...next };
      for (const tree of trees) tree.setEnabled(next.trees);
      for (const pole of poles) pole.setEnabled(next.poles);
      lines?.setEnabled(next.lines);
    },
    setColors(poleColor: Color3, conductorColor: Color3, treeColor: Color3 = poleColor) {
      treeMaterial.emissiveColor.copyFrom(treeColor);
      material.emissiveColor.copyFrom(poleColor);
      lineColor = conductorColor.clone();
      lines?.color.copyFrom(conductorColor);
    },
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      treeTemplate.dispose();
      treeMaterial.dispose();
      template.dispose();
      material.dispose();
      assets = EMPTY_NETWORK_ASSETS;
    },
  };
}
